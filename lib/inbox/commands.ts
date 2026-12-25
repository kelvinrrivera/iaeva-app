/**
 * Comandos de la bandeja (T48).
 *
 * Responder, aceptar, transferir, devolver a la IA y anotar. Todo pasa por aquí, y todo
 * comprueba en servidor.
 *
 * ## Las comprobaciones no se pueden saltar llamando directo a la API
 *
 * El plan lo exige: «verificar propietario/revisión, ventana, plantilla, propósito y cuota
 * en servidor, incluso si se llama directamente a la API». No están en la interfaz: están
 * aquí, y la interfaz solo las anticipa para no ofrecer un botón que va a fallar.
 *
 * ## Enviar pasa por la outbox oficial
 *
 * No hay un camino rápido para mensajes humanos. La outbox aplica reintentos, idempotencia
 * y el estado `unknown` cuando se pierde el ACK; un envío directo tendría que reimplementar
 * las tres cosas, y la que se olvidaría es la tercera.
 *
 * ## Una nota nunca sale al paciente
 *
 * Las notas van a `ConversationNote`, que es una tabla distinta. El emisor lee de
 * `InboxMessage` y esa consulta no la toca. No es una bandera que alguien pueda olvidar
 * filtrar: es que no hay camino.
 */

import type { PrismaClient } from '@prisma/client';
import { enqueueMessage } from '@/lib/messaging/outbox';
import { decideSendMode, type TemplateCandidate } from '@/lib/whatsapp/session-window';
import { canSendOnOfficialChannel } from '@/lib/whatsapp/connection-health';
import { checkKillSwitch } from '@/lib/monitoring/kill-switch';
import { supersedeDrafts } from './drafts';
import type { OutboundKind } from './attachment';

export type CommandError =
  | 'NOT_FOUND'
  | 'NOT_OWNER'
  | 'EMPTY_BODY'
  | 'WINDOW_CLOSED'
  | 'CHANNEL_BLOCKED'
  | 'FEATURE_STOPPED'
  | 'UPLOAD_FAILED'
  | 'ALREADY_TAKEN'
  | 'CONFLICT';

export type CommandResult<T = unknown> =
  | ({ ok: true } & T)
  | { ok: false; code: CommandError; detail: string };

export interface CommandContext {
  shopId: string;
  actorId: string;
}

/** Longitud máxima de un mensaje de WhatsApp. */
const MAX_BODY = 4096;
/** Y del texto que acompaña a una foto o un documento. */
const MAX_CAPTION = 1024;

/**
 * Acepta la atención de una conversación.
 *
 * Compare-and-swap sobre `humanTakerId: null`: si dos personas pulsan «aceptar» a la vez,
 * una gana y la otra recibe `ALREADY_TAKEN`. Sin esto, ambas creerían tenerla y el
 * paciente recibiría dos respuestas distintas al mismo mensaje.
 */
export async function acceptConversation(
  prisma: PrismaClient,
  ctx: CommandContext,
  conversationId: string,
  now: Date = new Date(),
): Promise<CommandResult<{ alreadyMine: boolean }>> {
  const conv = await prisma.whatsAppConversation.findFirst({
    where: { id: conversationId, shopId: ctx.shopId },
    select: { humanTakerId: true },
  });

  if (!conv) {
    return { ok: false, code: 'NOT_FOUND', detail: 'La conversación no existe aquí.' };
  }

  // Aceptar lo que ya se tiene aceptado no es un error, pero tampoco un cambio.
  if (conv.humanTakerId === ctx.actorId) {
    return { ok: true, alreadyMine: true };
  }

  const updated = await prisma.whatsAppConversation.updateMany({
    where: { id: conversationId, shopId: ctx.shopId, humanTakerId: null },
    data: {
      humanTakerId: ctx.actorId,
      controlMode: 'HUMAN',
      humanTookOverAt: now,
      takeoverReason: 'dashboard',
      // Se limpia la reanudación automática: el cron no debe devolver a la IA una
      // conversación que una persona está atendiendo ahora mismo.
      botResumesAt: null,
    },
  });

  if (updated.count === 0) {
    return {
      ok: false,
      code: 'ALREADY_TAKEN',
      detail: 'Otra persona la aceptó primero. Pídele que te la transfiera.',
    };
  }

  return { ok: true, alreadyMine: false };
}

/**
 * Transfiere la conversación a otra persona.
 *
 * Exige ser quien la tiene, o tener permiso de reasignación. Quitarle una conversación a
 * alguien que está escribiendo produce dos respuestas al paciente.
 */
export async function transferConversation(
  prisma: PrismaClient,
  ctx: CommandContext,
  conversationId: string,
  toUserId: string,
  opts: { force?: boolean; now?: Date } = {},
): Promise<CommandResult<object>> {
  const conv = await prisma.whatsAppConversation.findFirst({
    where: { id: conversationId, shopId: ctx.shopId },
    select: { humanTakerId: true },
  });

  if (!conv) {
    return { ok: false, code: 'NOT_FOUND', detail: 'La conversación no existe aquí.' };
  }

  if (conv.humanTakerId && conv.humanTakerId !== ctx.actorId && !opts.force) {
    return {
      ok: false,
      code: 'NOT_OWNER',
      detail: 'La tiene otra persona. Hace falta permiso de reasignación para moverla.',
    };
  }

  // El destinatario debe ser del equipo de esta clínica. Sin esto, transferir a un id
  // arbitrario dejaría la conversación en manos de nadie y sin responsable visible.
  const destino = await prisma.membership.findFirst({
    where: { userId: toUserId, shopId: ctx.shopId, status: 'ACTIVE' },
    select: { id: true },
  });

  if (!destino) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      detail: 'Esa persona no pertenece al equipo activo de esta clínica.',
    };
  }

  await prisma.whatsAppConversation.update({
    where: { id: conversationId },
    data: {
      humanTakerId: toUserId,
      controlMode: 'HUMAN',
      humanTookOverAt: opts.now ?? new Date(),
      takeoverReason: 'dashboard',
      botResumesAt: null,
    },
  });

  return { ok: true };
}

/**
 * Devuelve el control a la IA.
 *
 * **Explícito**, no por caducidad. El plan lo pide así: una conversación que vuelve sola a
 * la IA mientras la recepcionista redacta produce dos interlocutores a la vez.
 */
export async function returnToBot(
  prisma: PrismaClient,
  ctx: CommandContext,
  conversationId: string,
  opts: { force?: boolean } = {},
): Promise<CommandResult<object>> {
  // Devolver a la IA una conversación que atiende otra persona la deja hablando a la vez
  // que la IA. Solo quien la atiende, o quien puede reasignar.
  const actual = await prisma.whatsAppConversation.findFirst({
    where: { id: conversationId, shopId: ctx.shopId },
    select: { humanTakerId: true },
  });
  if (actual?.humanTakerId && actual.humanTakerId !== ctx.actorId && !opts.force) {
    return {
      ok: false,
      code: 'NOT_OWNER',
      detail: 'La atiende otra persona. Solo ella o un responsable puede devolverla a la IA.',
    };
  }

  const updated = await prisma.whatsAppConversation.updateMany({
    where: { id: conversationId, shopId: ctx.shopId },
    data: {
      controlMode: 'BOT',
      humanTakerId: null,
      botResumesAt: null,
      takeoverReason: null,
    },
  });

  if (updated.count === 0) {
    return { ok: false, code: 'NOT_FOUND', detail: 'La conversación no existe aquí.' };
  }

  return { ok: true };
}

export interface ReplyInput {
  conversationId: string;
  body: string;
  /** Idempotencia: el mismo id no envía dos veces. Lo genera el navegador. */
  clientMessageId: string;
  /** Para decidir plantilla si la ventana está cerrada. */
  purpose?: string;
  language?: string;
  /** Archivo o nota de voz. Con él, `body` es el texto que lo acompaña y puede ir vacío. */
  attachment?: ReplyAttachment;
}

export interface ReplyAttachment {
  kind: OutboundKind;
  mime: string;
  filename: string;
  voice: boolean;
  /** Sube el archivo y devuelve su id. Solo se llama cuando ya se sabe que se puede enviar. */
  upload: () => Promise<string>;
}

export interface ReplyDeps {
  /** Último mensaje entrante, para saber si la ventana de 24 h sigue abierta. */
  lastInboundAt: Date | null;
  templates: TemplateCandidate[];
  recipient: string;
}

/**
 * Envía una respuesta humana.
 *
 * El orden de las comprobaciones importa, y va de lo más barato y más grave a lo más caro:
 *
 *  1. cuerpo vacío — no se toca nada por un clic accidental;
 *  2. interruptor de emergencia — si se paró el envío, se paró para todos;
 *  3. salud del canal — un token revocado no se arregla reintentando;
 *  4. ventana de 24 h — fuera de ella el texto libre no sale, tampoco para humanos;
 *  5. propiedad — quien la aceptó la atiende.
 *
 * El punto 4 es el que más sorprende a recepción: **la ventana también aplica a las
 * personas**. No es una limitación del producto, es de Meta, y saltársela con texto libre
 * es lo que hace que un número acabe restringido.
 */
export async function sendHumanReply(
  prisma: PrismaClient,
  ctx: CommandContext,
  input: ReplyInput,
  deps: ReplyDeps,
  now: Date = new Date(),
): Promise<CommandResult<{ messageId: string; outboxId: string; duplicate: boolean }>> {
  const body = input.body.trim();

  const file = input.attachment;

  if (!body && !file) {
    return { ok: false, code: 'EMPTY_BODY', detail: 'El mensaje está vacío.' };
  }
  const maxBody = file ? MAX_CAPTION : MAX_BODY;
  if (body.length > maxBody) {
    return {
      ok: false,
      code: 'EMPTY_BODY',
      detail: `El mensaje supera los ${maxBody} caracteres que admite WhatsApp${file ? ' junto a un archivo' : ''}.`,
    };
  }

  // 2. Interruptor de emergencia. Si se paró el envío por un incidente, una respuesta
  // manual no es la excepción: es exactamente lo que se quiso parar.
  const kill = await checkKillSwitch(prisma, 'whatsapp_send', { shopId: ctx.shopId });
  if (!kill.allowed) {
    return {
      ok: false,
      code: 'FEATURE_STOPPED',
      detail: `El envío está detenido: ${kill.blockedBy?.reason ?? 'incidente en curso'}.`,
    };
  }

  // 3. Salud del canal.
  const canal = await canSendOnOfficialChannel(prisma, { shopId: ctx.shopId });
  if (!canal.allowed) {
    return {
      ok: false,
      code: 'CHANNEL_BLOCKED',
      detail: canal.blockedBy?.action ?? 'El canal oficial no puede enviar ahora.',
    };
  }

  // 4. Ventana de servicio.
  const decision = decideSendMode(
    { lastInboundAt: deps.lastInboundAt, now },
    { purpose: input.purpose ?? 'service', language: input.language ?? 'es' },
    deps.templates,
  );

  if (decision.mode === 'blocked') {
    return {
      ok: false,
      code: 'WINDOW_CLOSED',
      detail:
        'Han pasado más de 24 h desde el último mensaje del paciente, así que Meta no ' +
        `permite texto libre. ${decision.detail} Puedes escribir una nota interna.`,
    };
  }

  if (file && decision.mode !== 'free_text') {
    return {
      ok: false,
      code: 'WINDOW_CLOSED',
      detail: 'Solo se pueden enviar archivos y audios en las 24 h siguientes al último mensaje del paciente.',
    };
  }

  // 5. Propiedad.
  const conv = await prisma.whatsAppConversation.findFirst({
    where: { id: input.conversationId, shopId: ctx.shopId },
    select: { humanTakerId: true },
  });

  if (!conv) {
    return { ok: false, code: 'NOT_FOUND', detail: 'La conversación no existe aquí.' };
  }
  if (conv.humanTakerId && conv.humanTakerId !== ctx.actorId) {
    return {
      ok: false,
      code: 'NOT_OWNER',
      detail: 'Otra persona la tiene aceptada. Pídele que te la transfiera.',
    };
  }

  // Idempotencia: si el mismo `clientMessageId` ya existe, se devuelve aquel. Un doble
  // clic o un reintento tras un timeout no pueden producir dos mensajes al paciente.
  const ya = await prisma.inboxMessage.findFirst({
    where: { shopId: ctx.shopId, clientMessageId: input.clientMessageId },
    select: { id: true },
  });

  if (ya) {
    return { ok: true, messageId: ya.id, outboxId: '', duplicate: true };
  }

  // Antes de quedarse la conversación: si el archivo no sube, no ha cambiado nada.
  let mediaId: string | null = null;
  if (file) {
    try {
      mediaId = await file.upload();
    } catch (e) {
      return { ok: false, code: 'UPLOAD_FAILED', detail: e instanceof Error ? e.message : 'No se pudo subir el archivo.' };
    }
  }

  // Responder es aceptar. Si la conversación no la atiende nadie, quien escribe se la
  // queda y la IA deja de contestar: si no, el paciente recibiría la respuesta de la
  // persona y la de la IA a la vez. Compare-and-swap, como `acceptConversation`.
  if (!conv.humanTakerId) {
    const tomada = await prisma.whatsAppConversation.updateMany({
      where: { id: input.conversationId, shopId: ctx.shopId, humanTakerId: null },
      data: {
        humanTakerId: ctx.actorId,
        controlMode: 'HUMAN',
        humanTookOverAt: now,
        takeoverReason: 'manual_reply',
        botResumesAt: null,
      },
    });
    if (tomada.count === 0) {
      return {
        ok: false,
        code: 'NOT_OWNER',
        detail: 'Otra persona acaba de aceptarla. Pídele que te la transfiera.',
      };
    }
  }

  const message = await prisma.inboxMessage.create({
    data: {
      shopId: ctx.shopId,
      conversationId: input.conversationId,
      actorKind: 'staff',
      actorId: ctx.actorId,
      direction: 'outbound',
      // Un documento sin texto se reconoce en el hilo por su nombre.
      body: body || (file?.kind === 'document' ? file.filename : null),
      mediaRef: mediaId,
      mediaType: file?.mime ?? null,
      clientMessageId: input.clientMessageId,
      // `sent` es lo que sabemos: que se encoló. Entregado y leído los fija el recibo.
      deliveryStatus: 'sent',
      sentAt: now,
      updatedAt: now,
    },
    select: { id: true },
  });

  const outbox = await enqueueMessage(prisma, {
    shopId: ctx.shopId,
    channel: 'whatsapp',
    recipient: deps.recipient,
    // Responder a un paciente es prestar el servicio, también al retomar con plantilla.
    purpose: 'service',
    // La clave de deduplicación es la del cliente: un reintento de la misma petición no
    // encola dos envíos aunque la fila de mensaje ya existiera.
    dedupKey: `inbox:${input.clientMessageId}`,
    payload: {
      kind: file ? 'media' : decision.mode === 'template' ? 'template' : 'text',
      text: body,
      ...(decision.mode === 'template'
        ? { templateKey: input.purpose ?? 'service' }
        : {}),
      ...(file && mediaId
        ? { media: { mediaId, kind: file.kind, filename: file.filename, caption: body || null, voice: file.voice } }
        : {}),
      inboxMessageId: message.id,
      actorId: ctx.actorId,
    },
  });

  // Ya contestó una persona: el borrador del asistente no debe salir después.
  await supersedeDrafts(prisma, ctx.shopId, input.conversationId);

  return { ok: true, messageId: message.id, outboxId: outbox.id, duplicate: false };
}

/**
 * Escribe una nota interna.
 *
 * **No pasa por la outbox.** Ni por `InboxMessage`. Una nota que pudiera acabar en el
 * transporte sería una fuga de la peor clase: las notas dicen cosas como «llamó tres
 * veces, está molesto».
 *
 * Tampoco entra en el contexto del bot: el modelo no debe leer lo que el equipo opina de
 * un paciente.
 */
export async function addNote(
  prisma: PrismaClient,
  ctx: CommandContext,
  conversationId: string,
  body: string,
  mentions: string[] = [],
  now: Date = new Date(),
): Promise<CommandResult<{ noteId: string }>> {
  const texto = body.trim();
  if (!texto) {
    return { ok: false, code: 'EMPTY_BODY', detail: 'La nota está vacía.' };
  }

  const conv = await prisma.whatsAppConversation.findFirst({
    where: { id: conversationId, shopId: ctx.shopId },
    select: { id: true },
  });

  if (!conv) {
    return { ok: false, code: 'NOT_FOUND', detail: 'La conversación no existe aquí.' };
  }

  // Las menciones se limitan al equipo activo: mencionar a alguien que ya no está
  // produciría un aviso a una persona sin acceso.
  const validas = mentions.length
    ? (
        await prisma.membership.findMany({
          where: { userId: { in: mentions }, shopId: ctx.shopId, status: 'ACTIVE' },
          select: { userId: true },
        })
      ).map((m) => m.userId)
    : [];

  const note = await prisma.conversationNote.create({
    data: {
      shopId: ctx.shopId,
      conversationId,
      authorId: ctx.actorId,
      body: texto,
      mentions: validas,
      updatedAt: now,
    },
    select: { id: true },
  });

  return { ok: true, noteId: note.id };
}

/**
 * Actualiza el estado de entrega con un recibo del proveedor.
 *
 * Solo avanza: `read` no vuelve a `delivered` porque llegue un recibo antiguo. Meta no
 * garantiza el orden de los webhooks, y retroceder mostraría a recepción que un mensaje
 * leído «ya no» lo está.
 */
const STATUS_RANK: Record<string, number> = {
  unknown: 0, sent: 1, delivered: 2, read: 3, failed: 4,
};

export async function applyDeliveryReceipt(
  prisma: PrismaClient,
  ctx: { shopId: string },
  providerMessageId: string,
  status: 'delivered' | 'read' | 'failed',
  at: Date,
  failureReason?: string,
): Promise<{ applied: boolean }> {
  const m = await prisma.inboxMessage.findFirst({
    where: { shopId: ctx.shopId, providerMessageId },
    select: { id: true, deliveryStatus: true },
  });

  if (!m) return { applied: false };

  const actual = STATUS_RANK[m.deliveryStatus ?? 'sent'] ?? 0;
  const nuevo = STATUS_RANK[status] ?? 0;

  // Un recibo que llega tarde no retrocede el estado.
  if (nuevo <= actual && status !== 'failed') return { applied: false };

  await prisma.inboxMessage.update({
    where: { id: m.id },
    data: {
      deliveryStatus: status,
      ...(status === 'delivered' ? { deliveredAt: at } : {}),
      ...(status === 'read' ? { readAt: at, deliveredAt: at } : {}),
      ...(status === 'failed' ? { failureReason: failureReason ?? null } : {}),
    },
  });

  return { applied: true };
}
