/**
 * Mensajes que no son texto: fotos, documentos, notas de voz que no se entienden.
 *
 * Antes se descartaban en silencio: el paciente no recibía respuesta y la clínica no tenía
 * forma de saber que había escrito. Lo que tiene que ser cierto: todo mensaje de un paciente
 * queda en la bandeja, y el asistente nunca finge haber visto una imagen.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase, createTestPrismaClient, neutraliseProviderCredentials, type EphemeralDatabase,
} from './setup';

const h = vi.hoisted(() => ({
  db: null as any,
  prompts: [] as any[],
  sent: [] as string[],
  transcript: null as string | null,
  transcribeArgs: [] as any[],
}));

vi.mock('@/lib/database', () => ({ get db() { return h.db; } }));
vi.mock('ai', async (orig) => ({
  ...(await orig<typeof import('ai')>()),
  generateText: vi.fn(async ({ messages }: any) => { h.prompts.push(messages); return { text: 'Claro, dime.', steps: [] }; }),
}));
vi.mock('@/lib/whatsapp/voice-transcriber', () => ({
  transcribeMetaVoiceNote: async (...a: any[]) => { h.transcribeArgs.push(a); return h.transcript; },
}));
vi.mock('@/lib/whatsapp/sender', () => {
  const send = async (p: any) => { h.sent.push(p.message ?? p.bodyText); return { success: true, messageId: `wamid.out${h.sent.length}` }; };
  return {
    sendWhatsAppMessage: send, sendInteractiveList: send, sendInteractiveButtons: send,
    sendLocation: send, sendTypingIndicator: async () => undefined,
  };
});

let eph: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;
let run: typeof import('@/lib/whatsapp/inbound-processor')['processInboundMessage'];
let shopId: string;
const PHONE = '34612345678';
let n = 0;

const incoming = (m: Record<string, unknown>) => ({
  contacts: [{ profile: { name: 'Marta' }, wa_id: PHONE }],
  messages: [{ from: PHONE, id: `wamid.${++n}`, timestamp: '1', ...m }],
});
const photo = (caption?: string) => incoming({ type: 'image', image: { id: '123456', mime_type: 'image/jpeg', caption } });
const voice = () => incoming({ type: 'audio', audio: { id: '777', mime_type: 'audio/ogg; codecs=opus' } });
const inbound = () => prisma.inboxMessage.findMany({ where: { shopId, direction: 'inbound' }, orderBy: { createdAt: 'asc' } });

beforeAll(async () => {
  neutraliseProviderCredentials();
  eph = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: eph.url, DIRECT_URL: eph.url }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(eph.url));
  h.db = prisma;
  ({ processInboundMessage: run } = await import('@/lib/whatsapp/inbound-processor'));
  shopId = (await prisma.shop.create({
    data: {
      name: 'Clínica Sol', country: 'ES', timezone: 'UTC',
      whatsappProvider: 'META', whatsappEnabled: true, subscriptionStatus: 'ACTIVE',
    } as any,
  })).id;
});
afterAll(async () => { await disconnect?.(); eph?.drop(); });
beforeEach(async () => {
  h.prompts = []; h.sent = []; h.transcript = null; h.transcribeArgs = [];
  await prisma.inboxMessage.deleteMany();
  await prisma.administrativeCase.deleteMany();
  await prisma.chatHistory.deleteMany();
  await prisma.whatsAppConversation.deleteMany();
  await prisma.shop.update({ where: { id: shopId }, data: { assistantSupervised: false } });
});

describe('fotos y documentos', () => {
  it('una foto sin texto llega a la bandeja y el paciente recibe respuesta', async () => {
    expect(await run(photo(), shopId)).toBe('attachment');
    const [m] = await inbound();
    expect(m).toMatchObject({ mediaRef: '123456', mediaType: 'image/jpeg', body: null });
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toMatch(/no puedo ver/i);
    expect(h.sent[0]).toMatch(/\bIA\b/);
    expect(h.prompts, 'el modelo no interviene').toHaveLength(0);
  });

  it('avisa al equipo con un solo pendiente aunque lleguen varias', async () => {
    await run(photo(), shopId);
    await run(photo(), shopId);
    expect(await prisma.administrativeCase.count({ where: { shopId, reasonCode: 'patient_attachment' } })).toBe(1);
  });

  it('un álbum de fotos recibe una sola respuesta', async () => {
    await Promise.all([run(photo(), shopId), run(photo(), shopId), run(photo(), shopId)]);
    expect(await inbound()).toHaveLength(3);
    expect(h.sent).toHaveLength(1);
  });

  it('con texto, el asistente atiende el texto y sabe que hay una foto que no ve', async () => {
    expect(await run(photo('Quiero cita para esto'), shopId)).toBe('sent');
    const [m] = await inbound();
    expect(m).toMatchObject({ body: 'Quiero cita para esto', mediaRef: '123456' });
    const last = h.prompts[0].at(-1).content;
    expect(last).toContain('Quiero cita para esto');
    expect(last).toMatch(/no puedes ver/i);
  });

  it('un texto de urgencia en el pie de foto activa la política de seguridad', async () => {
    await run(photo('No puedo respirar, mira'), shopId);
    expect(h.prompts).toHaveLength(0);
    const c = await prisma.whatsAppConversation.findFirstOrThrow({ where: { shopId } });
    expect(c.takeoverReason).toBe('safety_policy');
  });

  it('si una persona atiende, se guarda pero el asistente no contesta', async () => {
    await prisma.whatsAppConversation.create({
      data: { shopId, phoneNumber: PHONE, stateJson: '{}', controlMode: 'HUMAN', humanTakerId: 'u1', humanTookOverAt: new Date(), botResumesAt: new Date(Date.now() + 3_600_000) },
    });
    expect(await run(photo(), shopId)).toBe('silenced');
    expect(await inbound()).toHaveLength(1);
    expect(h.sent).toHaveLength(0);
  });

  it('en modo de aprobación no sale nada sin que lo apruebe alguien', async () => {
    await prisma.shop.update({ where: { id: shopId }, data: { assistantSupervised: true } });
    await run(photo(), shopId);
    expect(await inbound()).toHaveLength(1);
    expect(h.sent).toHaveLength(0);
  });

  it('un mensaje de tipo desconocido también queda registrado', async () => {
    await run(incoming({ type: 'unsupported', errors: [{ code: 131051 }] }), shopId);
    expect((await inbound())[0].body).toBeTruthy();
    expect(h.sent).toHaveLength(1);
  });

  it('una reacción no genera ni entrada ni respuesta', async () => {
    expect(await run(incoming({ type: 'reaction', reaction: { emoji: '👍', message_id: 'x' } }), shopId)).toBe('no_text');
    expect(await inbound()).toHaveLength(0);
    expect(h.sent).toHaveLength(0);
  });
});

describe('notas de voz', () => {
  it('se transcribe con las credenciales de la clínica', async () => {
    h.transcript = 'Hola';
    await run(voice(), shopId);
    expect(h.transcribeArgs[0]).toEqual(['777', shopId]);
  });

  it('la transcripción queda en la bandeja y el asistente la recuerda al confirmar', async () => {
    h.transcript = 'Quiero una cita mañana';
    expect(await run(voice(), shopId)).toBe('awaiting_voice_confirmation');
    expect((await inbound())[0]).toMatchObject({ body: 'Quiero una cita mañana', mediaRef: '777' });
    await run(incoming({ type: 'text', text: { body: 'sí' } }), shopId);
    expect(JSON.stringify(h.prompts[0])).toContain('Quiero una cita mañana');
  });

  it('si no se entiende, se guarda y se pide por escrito', async () => {
    expect(await run(voice(), shopId)).toBe('attachment');
    expect((await inbound())[0].mediaRef).toBe('777');
    expect(h.sent[0]).toMatch(/escrib/i);
  });

  it('una urgencia de voz no espera confirmación', async () => {
    h.transcript = 'Me duele mucho el pecho y no puedo respirar';
    await run(voice(), shopId);
    expect(h.sent[0]).not.toMatch(/¿Es correcto\?/);
    const c = await prisma.whatsAppConversation.findFirstOrThrow({ where: { shopId } });
    expect(c.takeoverReason).toBe('safety_policy');
  });
});

describe('petición de una persona', () => {
  it('el mensaje llega a la bandeja', async () => {
    expect(await run(incoming({ type: 'text', text: { body: 'Quiero hablar con una persona' } }), shopId)).toBe('escalated');
    expect((await inbound())[0]?.body).toBe('Quiero hablar con una persona');
  });

  it('y aparece en «Esperando»', async () => {
    await run(incoming({ type: 'text', text: { body: 'Quiero hablar con una persona' } }), shopId);
    const { listConversations } = await import('@/lib/inbox/queries');
    expect(await listConversations(prisma, { shopId, userId: 'u1' }, { filter: 'waiting_human' })).toHaveLength(1);
  });

  it('si ya contestó alguien desde el móvil, no está esperando', async () => {
    const { markHumanTakeover } = await import('@/lib/whatsapp/bot-control');
    await markHumanTakeover(shopId, PHONE, 'manual_reply');
    const { listConversations } = await import('@/lib/inbox/queries');
    expect(await listConversations(prisma, { shopId, userId: 'u1' }, { filter: 'waiting_human' })).toHaveLength(0);
  });
});
