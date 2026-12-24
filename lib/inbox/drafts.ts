/**
 * Modo de aprobación: borradores del asistente.
 *
 * El asistente prepara la respuesta y los cambios de agenda; una persona los aprueba, los
 * corrige o los descarta. Hasta entonces el paciente no recibe nada y la agenda no cambia.
 *
 * Los textos fijos (urgencias, «te paso con una persona», confirmar una nota de voz) no
 * pasan por aquí: esperar a que alguien apruebe el aviso de una urgencia sería peligroso.
 */

import { Prisma, type PrismaClient } from '@prisma/client';
import { needsOpeningDisclosure, withOpeningDisclosure } from '@/lib/ai/disclosure';
import { checkKillSwitch } from '@/lib/monitoring/kill-switch';
import { canSendOnOfficialChannel } from '@/lib/whatsapp/connection-health';
import { applyProposedActions, clearBookingScratch, type ProposedAction } from '@/lib/whatsapp/agent/proposed-actions';
import type { PendingInteractive, ScratchState } from '@/lib/whatsapp/agent/tools';
import { sendAgentReply } from '@/lib/whatsapp/send-agent-reply';
import { recordAiReply } from './ingest';
import { publishInboxEvent } from './publish';
import type { DraftView } from './types';

const WINDOW_MS = 24 * 60 * 60 * 1000;
/** Un envío que lleva más que esto a medias se interrumpió. */
const STUCK_MS = 2 * 60 * 1000;
/** Lo que puede tardar el asistente en preparar la respuesta a un mensaje recién llegado. */
const DRAFTING_MS = 60 * 1000;

export type DraftError =
  | 'NOT_FOUND' | 'NOT_OWNER' | 'CONFLICT' | 'INVALID_BODY' | 'WINDOW_CLOSED'
  | 'CHANNEL_BLOCKED' | 'FEATURE_STOPPED' | 'ACTION_FAILED' | 'SEND_FAILED';
export type DraftResult = { ok: true } | { ok: false; code: DraftError; detail: string };

const fail = (code: DraftError, detail: string): DraftResult => ({ ok: false, code, detail });
const actionsOf = (v: unknown) => (Array.isArray(v) ? v : []) as ProposedAction[];
const maxLengthOf = (i: PendingInteractive | null) => (i?.kind === 'list' || i?.kind === 'buttons' ? 1024 : 4096);

/** Avisa a las bandejas abiertas. Nunca bloquea. */
const notify = (shopId: string, conversationId: string, id: string) =>
  publishInboxEvent({ kind: 'conversation.updated', shopId, conversationId, occurredAt: new Date(), id });

/** El borrador pendiente, como contexto para el siguiente turno del asistente. */
export async function priorDraft(prisma: PrismaClient, shopId: string, conversationId: string) {
  const d = await prisma.assistantDraft.findFirst({
    where: { shopId, conversationId, status: 'PENDING' }, orderBy: { turnStartedAt: 'desc' },
  });
  if (!d) return null;
  return {
    body: d.body,
    state: (d.state ?? {}) as ScratchState,
    labels: [...new Set([...d.dropped, ...actionsOf(d.actions).map((a) => a.label)])],
  };
}

export async function createDraft(prisma: PrismaClient, input: {
  shopId: string; conversationId: string; body: string; interactive?: PendingInteractive;
  actions: ProposedAction[]; state: ScratchState; turnStartedAt: Date;
}): Promise<{ id: string }> {
  const { shopId, conversationId, turnStartedAt } = input;
  const draft = await prisma.$transaction(async (tx) => {
    const pending = await tx.assistantDraft.findMany({ where: { shopId, conversationId, status: 'PENDING' } });
    // Dos mensajes seguidos se preparan a la vez y pueden terminar al revés.
    const late = pending.some((d) => d.turnStartedAt > turnStartedAt);
    const labels = new Set(input.actions.map((a) => a.label));
    const before = pending.flatMap((d) => [...d.dropped, ...actionsOf(d.actions).map((a) => a.label)]);
    if (!late) {
      await tx.assistantDraft.updateMany({
        where: { id: { in: pending.map((d) => d.id) }, status: 'PENDING' }, data: { status: 'SUPERSEDED' },
      });
    }
    await tx.whatsAppConversation.updateMany({ where: { id: conversationId, shopId }, data: { lastActivityAt: new Date() } });
    return tx.assistantDraft.create({
      data: {
        shopId, conversationId, turnStartedAt,
        body: input.body,
        interactive: (input.interactive as unknown as Prisma.InputJsonValue) ?? Prisma.DbNull,
        actions: input.actions as unknown as Prisma.InputJsonValue,
        state: input.state as unknown as Prisma.InputJsonValue,
        dropped: [...new Set(before)].filter((l) => !labels.has(l)),
        status: late ? 'SUPERSEDED' : 'PENDING',
      },
      select: { id: true },
    });
  });
  await notify(shopId, conversationId, draft.id);
  return draft;
}

/** Ya contestó una persona: los borradores pendientes no deben salir después. */
export async function supersedeDrafts(prisma: PrismaClient, shopId: string, conversationId: string): Promise<void> {
  await prisma.assistantDraft.updateMany({
    where: { shopId, conversationId, status: 'PENDING' }, data: { status: 'SUPERSEDED' },
  });
}

export async function getOpenDraft(
  prisma: PrismaClient, shopId: string, conversationId: string, now: Date = new Date(),
): Promise<DraftView | null> {
  const d = await prisma.assistantDraft.findFirst({
    where: { shopId, conversationId, status: { in: ['PENDING', 'SENDING'] } }, orderBy: { turnStartedAt: 'desc' },
  });
  if (!d) return null;
  const i = d.interactive as unknown as PendingInteractive | null;
  return {
    id: d.id,
    body: d.body,
    actions: actionsOf(d.actions).map((a) => a.label),
    dropped: d.dropped,
    options:
      i?.kind === 'buttons' ? i.buttons.map((b) => b.title)
      : i?.kind === 'list' ? i.sections.flatMap((s) => s.rows.map((r) => r.title))
      : i?.kind === 'location' ? ['Ubicación en el mapa'] : [],
    maxLength: maxLengthOf(i),
    failureReason: d.failureReason,
    uncertain: d.status === 'SENDING' && !!d.decidedAt && now.getTime() - d.decidedAt.getTime() > STUCK_MS,
    createdAt: d.createdAt.toISOString(),
  };
}

/**
 * Aprueba un borrador: hace los cambios de agenda, envía el mensaje y lo registra.
 *
 * Si algo falla, el borrador vuelve a quedar pendiente con el motivo y se puede repetir
 * sin duplicar la cita. El paciente solo recibe el mensaje si la agenda quedó como dice.
 */
export async function approveDraft(
  prisma: PrismaClient,
  ctx: { shopId: string; actorId: string },
  draftId: string,
  opts: { body?: string },
  now: Date = new Date(),
): Promise<DraftResult> {
  const { shopId } = ctx;
  const d = await prisma.assistantDraft.findFirst({ where: { id: draftId, shopId } });
  const conv = d && await prisma.whatsAppConversation.findFirst({ where: { id: d.conversationId, shopId } });
  if (!d || !conv) return fail('NOT_FOUND', 'Este borrador no existe.');
  if (conv.humanTakerId && conv.humanTakerId !== ctx.actorId) {
    return fail('NOT_OWNER', 'Otra persona tiene aceptada esta conversación.');
  }

  const interactive = d.interactive as unknown as PendingInteractive | null;
  const edited = opts.body !== undefined && opts.body.trim() !== d.body.trim();
  let body = edited ? opts.body!.trim() : d.body;
  if (!body) return fail('INVALID_BODY', 'El mensaje está vacío.');
  if (edited) {
    // Quien corrige puede borrar sin querer el aviso de que contesta una IA.
    const last = await prisma.chatHistory.findFirst({
      where: { shopId, phoneNumber: conv.phoneNumber, role: 'assistant' },
      orderBy: { createdAt: 'desc' }, select: { createdAt: true },
    });
    if (needsOpeningDisclosure(last?.createdAt ?? null, now)) {
      const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { name: true } });
      body = withOpeningDisclosure(body, shop?.name);
    }
    if (body.length > maxLengthOf(interactive)) {
      return fail('INVALID_BODY', `El mensaje supera los ${maxLengthOf(interactive)} caracteres que admite WhatsApp.`);
    }
  }

  const kill = await checkKillSwitch(prisma, 'whatsapp_send', { shopId });
  if (!kill.allowed) return fail('FEATURE_STOPPED', 'El envío de mensajes está detenido por una incidencia.');
  const channel = await canSendOnOfficialChannel(prisma, { shopId });
  if (!channel.allowed) {
    return fail('CHANNEL_BLOCKED', channel.blockedBy?.action ?? 'WhatsApp no puede enviar mensajes ahora.');
  }

  const inbound = await prisma.inboxMessage.findFirst({
    where: { shopId, conversationId: conv.id, direction: 'inbound' },
    orderBy: { createdAt: 'desc' }, select: { createdAt: true },
  });
  if (!inbound || now.getTime() - inbound.createdAt.getTime() > WINDOW_MS) {
    return fail('WINDOW_CLOSED', 'Han pasado más de 24 h desde el último mensaje del paciente y WhatsApp ya no permite esta respuesta.');
  }
  if (inbound.createdAt > d.createdAt && now.getTime() - inbound.createdAt.getTime() < DRAFTING_MS) {
    return fail('CONFLICT', 'El paciente acaba de escribir. Espera unos segundos a la respuesta nueva.');
  }

  // Dos personas pulsan a la vez: solo una pasa de aquí.
  const claimed = await prisma.assistantDraft.updateMany({
    where: {
      id: d.id, shopId,
      OR: [{ status: 'PENDING' }, { status: 'SENDING', decidedAt: { lt: new Date(now.getTime() - STUCK_MS) } }],
    },
    data: { status: 'SENDING', decidedById: ctx.actorId, decidedAt: now, failureReason: null },
  });
  if (claimed.count === 0) return fail('CONFLICT', 'Este borrador ya no está pendiente: se envió, se descartó o hay uno más nuevo.');

  const giveBack = async (code: DraftError, detail: string) => {
    // Si mientras tanto llegó un borrador más nuevo, este ya no vuelve a la cola.
    const newer = await prisma.assistantDraft.count({
      where: { shopId, conversationId: conv.id, status: 'PENDING', turnStartedAt: { gt: d.turnStartedAt } },
    });
    await prisma.assistantDraft.update({
      where: { id: d.id },
      data: { status: newer ? 'SUPERSEDED' : 'PENDING', failureReason: detail, decidedAt: null, decidedById: null },
    });
    await notify(shopId, conv.id, d.id);
    return fail(code, detail);
  };

  const actions = actionsOf(d.actions);
  try {
    const problem = await applyProposedActions(prisma, { shopId, phone: conv.phoneNumber }, d.id, actions);
    if (problem) return await giveBack('ACTION_FAILED', `${problem} No se ha enviado nada al paciente.`);
  } catch (e) {
    console.error('[drafts] Fallo al aplicar las acciones', { shopId, draftId: d.id, error: (e as Error)?.message });
    return giveBack('ACTION_FAILED', 'No se pudo actualizar la agenda. No se ha enviado nada al paciente.');
  }

  // Un pin de mapa no lleva texto: si alguien lo corrigió, se manda lo que escribió.
  const sent = await sendAgentReply({
    to: conv.phoneNumber, shopId, message: body,
    interactive: edited && interactive?.kind === 'location' ? null : interactive,
  }).catch((e: Error) => ({ success: false, messageId: undefined, error: e?.message }));
  if (!sent.success) {
    return giveBack('SEND_FAILED', actions.length
      ? 'La agenda ya está actualizada, pero el mensaje no salió. Vuelve a enviarlo.'
      : 'El mensaje no salió. Vuelve a enviarlo.');
  }

  const state = { ...((d.state ?? {}) as ScratchState) };
  if (actions.some((a) => a.type === 'create')) clearBookingScratch(state);
  // Si una persona reescribió el resumen, los botones ya no confirman lo que decía el original.
  if (edited) state.confirmShown = undefined;

  // El mensaje ya salió. Primero se cierra el borrador, para que no pueda enviarse otra vez.
  await prisma.assistantDraft.update({ where: { id: d.id }, data: { status: 'SENT', ...(edited ? { sentBody: body } : {}) } });
  const client = await prisma.client.findFirst({ where: { shopId, phoneNumber: conv.phoneNumber }, select: { id: true } });
  await Promise.all([
    prisma.chatHistory.create({
      data: { shopId, phoneNumber: conv.phoneNumber, role: 'assistant', content: body, source: 'agent', clientId: client?.id ?? null },
    }),
    prisma.whatsAppConversation.update({
      where: { id: conv.id },
      data: {
        phase: 'agent', lastActivityAt: now,
        stateJson: JSON.stringify({ phase: 'agent', collected: state, updatedAt: now.toISOString() }),
      },
    }),
    recordAiReply(prisma, { shopId, conversationId: conv.id, body, providerMessageId: sent.messageId ?? null }),
  ]).catch((e) => console.error('[drafts] Enviado, pero no se pudo registrar', { shopId, draftId: d.id, error: e?.message }));
  await notify(shopId, conv.id, d.id);
  return { ok: true };
}

/** Descarta un borrador. No envía nada ni cambia la agenda. */
export async function discardDraft(
  prisma: PrismaClient, ctx: { shopId: string; actorId: string }, draftId: string, now: Date = new Date(),
): Promise<DraftResult> {
  const d = await prisma.assistantDraft.findFirst({
    where: { id: draftId, shopId: ctx.shopId }, select: { conversationId: true },
  });
  if (!d) return fail('NOT_FOUND', 'Este borrador no existe.');
  const r = await prisma.assistantDraft.updateMany({
    where: {
      id: draftId, shopId: ctx.shopId,
      OR: [{ status: 'PENDING' }, { status: 'SENDING', decidedAt: { lt: new Date(now.getTime() - STUCK_MS) } }],
    },
    data: { status: 'DISCARDED', decidedById: ctx.actorId, decidedAt: now },
  });
  if (r.count === 0) return fail('CONFLICT', 'Este borrador ya no está pendiente.');
  await notify(ctx.shopId, d.conversationId, draftId);
  return { ok: true };
}
