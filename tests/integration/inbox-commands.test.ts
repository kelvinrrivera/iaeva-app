/**
 * T48 — Respuesta humana, equipo y colaboración.
 *
 * El plan pide probar «dos recepcionistas respondiendo y carrera con IA ya en ejecución».
 * Ambos están aquí, y los dos producen el mismo daño si fallan: el paciente recibe dos
 * respuestas distintas a un solo mensaje y no sabe cuál vale.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';
import {
  acceptConversation,
  transferConversation,
  returnToBot,
  sendHumanReply,
  addNote,
  applyDeliveryReceipt,
} from '@/lib/inbox/commands';
import { listMessages, listNotes } from '@/lib/inbox/queries';
import { openIncident } from '@/lib/whatsapp/connection-health';
import { activateKillSwitch } from '@/lib/monitoring/kill-switch';
import type { TemplateCandidate } from '@/lib/whatsapp/session-window';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let conv: string;

const ANA = 'user_ana';
const LUIS = 'user_luis';
const AHORA = new Date('2026-09-24T12:00:00Z');
const RECIENTE = new Date(AHORA.getTime() - 60 * 60 * 1000);   // 1 h: ventana abierta
const VIEJO = new Date(AHORA.getTime() - 30 * 60 * 60 * 1000); // 30 h: ventana cerrada

const ctxAna = () => ({ shopId: shopA, actorId: ANA });
const ctxLuis = () => ({ shopId: shopA, actorId: LUIS });

const PLANTILLA_OK: TemplateCandidate[] = [
  { name: 'recordatorio', language: 'es', status: 'APPROVED', purpose: 'service', category: 'UTILITY' },
];

function deps(lastInboundAt: Date | null, templates: TemplateCandidate[] = []) {
  return { lastInboundAt, templates, recipient: '18095551111' };
}

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({ data: { name: 'Clínica A' } })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica B' } })).id;

  for (const [id, shopId] of [[ANA, shopA], [LUIS, shopA]] as const) {
    await prisma.user.create({ data: { id, phoneNumber: `pending:${id}` } });
    await prisma.membership.create({
      data: { userId: id, shopId, role: 'PROFESSIONAL', status: 'ACTIVE' },
    });
  }
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.outboxMessage.deleteMany({});
  await prisma.conversationNote.deleteMany({});
  await prisma.inboxMessage.deleteMany({});
  await prisma.killSwitch.deleteMany({});
  await prisma.channelIncident.deleteMany({});
  await prisma.whatsAppConversation.deleteMany({});

  conv = (await prisma.whatsAppConversation.create({
    data: { shopId: shopA, phoneNumber: '18095551111', stateJson: '{}' },
  })).id;
});

describe('T48 — dos recepcionistas a la vez', () => {
  it('solo una gana al aceptar', async () => {
    const [a, b] = await Promise.all([
      acceptConversation(prisma, ctxAna(), conv, AHORA),
      acceptConversation(prisma, ctxLuis(), conv, AHORA),
    ]);

    const ganadas = [a, b].filter((r) => r.ok && !r.alreadyMine);
    expect(ganadas).toHaveLength(1);

    const perdidas = [a, b].filter((r) => !r.ok);
    expect(perdidas).toHaveLength(1);
    if (!perdidas[0].ok) expect(perdidas[0].code).toBe('ALREADY_TAKEN');
  });

  it('aceptar lo ya aceptado no es un error', async () => {
    await acceptConversation(prisma, ctxAna(), conv, AHORA);
    const r = await acceptConversation(prisma, ctxAna(), conv, AHORA);

    expect(r.ok).toBe(true);
    if (r.ok) expect(r.alreadyMine).toBe(true);
  });

  it('quien no la aceptó no puede responder', async () => {
    await acceptConversation(prisma, ctxAna(), conv, AHORA);

    const r = await sendHumanReply(
      prisma, ctxLuis(),
      { conversationId: conv, body: 'Le confirmo', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_OWNER');
  });

  it('sin responsable, cualquiera del equipo responde', async () => {
    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Le confirmo', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );
    expect(r.ok).toBe(true);
  });
});

describe('T48 — carrera con la IA', () => {
  it('aceptar corta la reanudación automática', async () => {
    // El cron resume-bot no puede devolver a la IA una conversación que una persona
    // está atendiendo ahora mismo.
    await prisma.whatsAppConversation.update({
      where: { id: conv },
      data: { controlMode: 'BOT_PAUSED', botResumesAt: new Date(AHORA.getTime() + 60_000) },
    });

    await acceptConversation(prisma, ctxAna(), conv, AHORA);

    const c = await prisma.whatsAppConversation.findUniqueOrThrow({ where: { id: conv } });
    expect(c.botResumesAt).toBeNull();
    expect(c.controlMode).toBe('HUMAN');
    expect(c.humanTakerId).toBe(ANA);
  });

  it('devolver a la IA es explícito', async () => {
    await acceptConversation(prisma, ctxAna(), conv, AHORA);
    await returnToBot(prisma, ctxAna(), conv);

    const c = await prisma.whatsAppConversation.findUniqueOrThrow({ where: { id: conv } });
    expect(c.controlMode).toBe('BOT');
    expect(c.humanTakerId).toBeNull();
    // Y sin fecha de reanudación pendiente que la mueva otra vez.
    expect(c.botResumesAt).toBeNull();
  });
});

describe('T48 — idempotencia de envío', () => {
  it('el mismo clientMessageId no envía dos veces', async () => {
    // Un doble clic o un reintento tras un timeout no pueden producir dos mensajes.
    const a = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Le confirmo', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );
    const b = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Le confirmo', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );

    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(b.duplicate).toBe(true);
      expect(b.messageId).toBe(a.messageId);
    }

    expect(await prisma.inboxMessage.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('solo se encola un envío', async () => {
    await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Hola', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );
    await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Hola', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );

    expect(await prisma.outboxMessage.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('el mensaje queda atribuido a quien lo escribió', async () => {
    await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Le confirmo', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );

    const [m] = (await listMessages(prisma, { shopId: shopA }, conv)).messages;
    expect(m.actorKind).toBe('staff');
    expect(m.actorId).toBe(ANA);
    expect(m.direction).toBe('outbound');
  });
});

describe('T48 — la ventana de 24 h también aplica a humanos', () => {
  it('fuera de la ventana no sale texto libre', async () => {
    // No es una limitación del producto: es de Meta, y saltársela es lo que hace que un
    // número acabe restringido.
    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Le recuerdo su cita', clientMessageId: 'c1' },
      deps(VIEJO), AHORA,
    );

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('WINDOW_CLOSED');
  });

  it('el motivo ofrece la nota interna como alternativa', async () => {
    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Hola', clientMessageId: 'c1' },
      deps(VIEJO), AHORA,
    );

    if (!r.ok) expect(r.detail).toMatch(/nota interna/i);
  });

  it('con plantilla aprobada sí se puede', async () => {
    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Le recuerdo su cita', clientMessageId: 'c1' },
      deps(VIEJO, PLANTILLA_OK), AHORA,
    );
    expect(r.ok).toBe(true);
  });

  it('una plantilla no aprobada no autoriza', async () => {
    // Usar una pausada es lo que hace que Meta suspenda el número.
    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Hola', clientMessageId: 'c1' },
      deps(VIEJO, [{ ...PLANTILLA_OK[0], status: 'PAUSED' }]), AHORA,
    );
    expect(r.ok).toBe(false);
  });

  it('sin mensaje previo del paciente la ventana está cerrada', async () => {
    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Hola', clientMessageId: 'c1' },
      deps(null), AHORA,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('WINDOW_CLOSED');
  });
});

describe('T48 — el canal y los interruptores mandan', () => {
  it('un token revocado impide responder', async () => {
    await openIncident(prisma, { shopId: shopA }, { cause: 'token_revoked' });

    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Hola', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );

    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('CHANNEL_BLOCKED');
      // Y dice qué hacer, no solo que falló.
      expect(r.detail).toMatch(/conectar/i);
    }
  });

  it('el interruptor de emergencia también para a los humanos', async () => {
    // Si se paró el envío por un incidente, una respuesta manual no es la excepción:
    // es exactamente lo que se quiso parar.
    await activateKillSwitch(prisma, {
      feature: 'whatsapp_send',
      scope: { kind: 'shop', shopId: shopA },
      reason: 'Plantilla defectuosa saliendo mal',
      activatedBy: 'soporte',
    });

    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Hola', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('FEATURE_STOPPED');
  });

  it('un corte de red no bloquea el envío', async () => {
    // No saber si Meta responde no es saber que el canal está restringido.
    await openIncident(prisma, { shopId: shopA }, { cause: 'transport_down' });

    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Hola', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );
    expect(r.ok).toBe(true);
  });
});

describe('T48 — las notas nunca salen', () => {
  it('una nota no llega a la outbox', async () => {
    await addNote(prisma, ctxAna(), conv, 'Llamó tres veces, está molesto');

    expect(await prisma.outboxMessage.count()).toBe(0);
  });

  it('una nota no aparece entre los mensajes', async () => {
    await addNote(prisma, ctxAna(), conv, 'Nota interna');

    const page = await listMessages(prisma, { shopId: shopA }, conv);
    expect(page.messages).toHaveLength(0);
  });

  it('la nota sí se ve en su propia lista', async () => {
    await addNote(prisma, ctxAna(), conv, 'Nota interna');

    const notas = await listNotes(prisma, { shopId: shopA }, conv);
    expect(notas).toHaveLength(1);
    expect(notas[0].authorId).toBe(ANA);
  });

  it('una nota vacía se rechaza', async () => {
    const r = await addNote(prisma, ctxAna(), conv, '   ');
    expect(r.ok).toBe(false);
  });

  it('una nota en conversación ajena se rechaza', async () => {
    const r = await addNote(prisma, { shopId: shopB, actorId: ANA }, conv, 'Hola');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_FOUND');
  });

  it('solo se mencionan personas del equipo activo', async () => {
    // Mencionar a alguien que ya no está produciría un aviso a una persona sin acceso.
    const r = await addNote(
      prisma, ctxAna(), conv, 'Que lo mire', [LUIS, 'user_que_se_fue'],
    );
    expect(r.ok).toBe(true);

    const [n] = await listNotes(prisma, { shopId: shopA }, conv);
    expect(n.mentions).toEqual([LUIS]);
  });
});

describe('T48 — transferir', () => {
  it('quien la tiene puede transferirla', async () => {
    await acceptConversation(prisma, ctxAna(), conv, AHORA);
    const r = await transferConversation(prisma, ctxAna(), conv, LUIS);

    expect(r.ok).toBe(true);
    const c = await prisma.whatsAppConversation.findUniqueOrThrow({ where: { id: conv } });
    expect(c.humanTakerId).toBe(LUIS);
  });

  it('otra persona no la mueve sin permiso', async () => {
    // Quitarle una conversación a alguien que está escribiendo produce dos respuestas.
    await acceptConversation(prisma, ctxAna(), conv, AHORA);

    const r = await transferConversation(prisma, ctxLuis(), conv, LUIS);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_OWNER');
  });

  it('con permiso de reasignación sí', async () => {
    await acceptConversation(prisma, ctxAna(), conv, AHORA);

    const r = await transferConversation(prisma, ctxLuis(), conv, LUIS, { force: true });
    expect(r.ok).toBe(true);
  });

  it('no se transfiere a alguien de fuera del equipo', async () => {
    await acceptConversation(prisma, ctxAna(), conv, AHORA);

    const r = await transferConversation(prisma, ctxAna(), conv, 'user_externo');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_FOUND');
  });
});

describe('T48 — recibos de entrega', () => {
  it('un recibo avanza el estado', async () => {
    await prisma.inboxMessage.create({
      data: {
        shopId: shopA, conversationId: conv, actorKind: 'ai', direction: 'outbound',
        providerMessageId: 'wamid.1', deliveryStatus: 'sent', sentAt: AHORA,
        updatedAt: AHORA,
      },
    });

    const r = await applyDeliveryReceipt(
      prisma, { shopId: shopA }, 'wamid.1', 'read', AHORA,
    );
    expect(r.applied).toBe(true);

    const m = await prisma.inboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    expect(m.deliveryStatus).toBe('read');
    expect(m.readAt).not.toBeNull();
  });

  it('un recibo antiguo no retrocede el estado', async () => {
    // Meta no garantiza el orden de los webhooks. Retroceder mostraría a recepción que
    // un mensaje leído «ya no» lo está.
    await prisma.inboxMessage.create({
      data: {
        shopId: shopA, conversationId: conv, actorKind: 'ai', direction: 'outbound',
        providerMessageId: 'wamid.1', deliveryStatus: 'read',
        readAt: AHORA, deliveredAt: AHORA, updatedAt: AHORA,
      },
    });

    const r = await applyDeliveryReceipt(
      prisma, { shopId: shopA }, 'wamid.1', 'delivered', AHORA,
    );
    expect(r.applied).toBe(false);

    const m = await prisma.inboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    expect(m.deliveryStatus).toBe('read');
  });

  it('un fallo sí se aplica aunque el estado sea mayor', async () => {
    await prisma.inboxMessage.create({
      data: {
        shopId: shopA, conversationId: conv, actorKind: 'ai', direction: 'outbound',
        providerMessageId: 'wamid.1', deliveryStatus: 'delivered',
        deliveredAt: AHORA, updatedAt: AHORA,
      },
    });

    const r = await applyDeliveryReceipt(
      prisma, { shopId: shopA }, 'wamid.1', 'failed', AHORA, 'Número inválido',
    );
    expect(r.applied).toBe(true);
  });

  it('un recibo de otra clínica no toca nada', async () => {
    await prisma.inboxMessage.create({
      data: {
        shopId: shopA, conversationId: conv, actorKind: 'ai', direction: 'outbound',
        providerMessageId: 'wamid.1', deliveryStatus: 'sent', updatedAt: AHORA,
      },
    });

    const r = await applyDeliveryReceipt(
      prisma, { shopId: shopB }, 'wamid.1', 'read', AHORA,
    );
    expect(r.applied).toBe(false);
  });
});

describe('T48 — validaciones de cuerpo', () => {
  it('un mensaje vacío no se envía', async () => {
    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: '   ', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('EMPTY_BODY');
  });

  it('un mensaje que supera el límite de WhatsApp se rechaza antes de encolar', async () => {
    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'x'.repeat(5000), clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );
    expect(r.ok).toBe(false);
    expect(await prisma.outboxMessage.count()).toBe(0);
  });

  it('no se responde en una conversación de otra clínica', async () => {
    const r = await sendHumanReply(
      prisma, { shopId: shopB, actorId: ANA },
      { conversationId: conv, body: 'Hola', clientMessageId: 'c1' },
      deps(RECIENTE), AHORA,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_FOUND');
  });
});

describe('Responder es atender: la IA se calla', () => {
  it('quien responde sin responsable se queda la conversación y la IA deja de contestar', async () => {
    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Hola, soy Ana de recepción', clientMessageId: 'auto1' },
      deps(RECIENTE), AHORA,
    );
    expect(r.ok).toBe(true);
    const c = await prisma.whatsAppConversation.findUniqueOrThrow({ where: { id: conv } });
    expect(c.humanTakerId).toBe(ANA);
    expect(c.controlMode).toBe('HUMAN');
    expect(c.takeoverReason).toBe('manual_reply');
  });

  it('después, otra persona ya no puede responder', async () => {
    await sendHumanReply(prisma, ctxAna(), { conversationId: conv, body: 'Hola', clientMessageId: 'auto2' }, deps(RECIENTE), AHORA);
    const r = await sendHumanReply(prisma, ctxLuis(), { conversationId: conv, body: 'Hola', clientMessageId: 'auto3' }, deps(RECIENTE), AHORA);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_OWNER');
  });

  it('una respuesta rechazada (ventana cerrada) no se queda la conversación', async () => {
    await sendHumanReply(prisma, ctxAna(), { conversationId: conv, body: 'Hola', clientMessageId: 'auto4' }, deps(VIEJO), AHORA);
    const c = await prisma.whatsAppConversation.findUniqueOrThrow({ where: { id: conv } });
    expect(c.humanTakerId).toBeNull();
  });

  it('retomar con la plantilla de seguimiento fuera de 24 h sí sale y la acepta', async () => {
    const r = await sendHumanReply(
      prisma, ctxAna(),
      { conversationId: conv, body: 'Hola. Te escribimos…', clientMessageId: 'seg1', purpose: 'conversation_followup' },
      deps(VIEJO, [{ name: 'seguimiento', language: 'es', status: 'APPROVED', purpose: 'conversation_followup', category: 'UTILITY' }]),
      AHORA,
    );
    expect(r.ok).toBe(true);
    const c = await prisma.whatsAppConversation.findUniqueOrThrow({ where: { id: conv } });
    expect(c.humanTakerId).toBe(ANA);
  });
});

describe('Devolver a la IA', () => {
  it('quien no la atiende no la devuelve, salvo con permiso de reasignación', async () => {
    await acceptConversation(prisma, ctxAna(), conv, AHORA);
    const sin = await returnToBot(prisma, ctxLuis(), conv);
    expect(sin.ok).toBe(false);
    if (!sin.ok) expect(sin.code).toBe('NOT_OWNER');
    const con = await returnToBot(prisma, ctxLuis(), conv, { force: true });
    expect(con.ok).toBe(true);
  });

  it('una conversación en espera sin responsable se puede devolver', async () => {
    await prisma.whatsAppConversation.update({ where: { id: conv }, data: { controlMode: 'BOT_PAUSED' } });
    const r = await returnToBot(prisma, ctxLuis(), conv);
    expect(r.ok).toBe(true);
  });
});
