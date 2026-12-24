/**
 * Modo de aprobación: el asistente propone y una persona decide.
 *
 * Lo que tiene que ser cierto: sin aprobación no sale nada al paciente ni cambia la agenda;
 * al aprobar pasa exactamente lo que se mostró, una sola vez.
 *
 * El modelo y el envío por WhatsApp están simulados; la base y las reglas son reales.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase, createTestPrismaClient, neutraliseProviderCredentials, type EphemeralDatabase,
} from './setup';

const h = vi.hoisted(() => ({
  db: null as any,
  /** Lo que «hace» el modelo en el turno: recibe las herramientas y devuelve el texto. */
  model: (async () => 'hola') as (tools: any, system: string) => Promise<string>,
  sent: [] as Array<{ kind: string; to: string; body?: string; raw: any }>,
  sendOk: true,
}));

vi.mock('@/lib/database', () => ({ get db() { return h.db; } }));
vi.mock('ai', async (orig) => ({
  ...(await orig<typeof import('ai')>()),
  generateText: vi.fn(async ({ tools, system }: any) => ({ text: await h.model(tools, system), steps: [] })),
}));
vi.mock('@/lib/whatsapp/sender', () => {
  const via = (kind: string) => async (p: any) => {
    if (!h.sendOk) return { success: false, error: 'canal caído' };
    h.sent.push({ kind, to: p.to, body: p.message ?? p.bodyText, raw: p });
    return { success: true, messageId: `wamid.${h.sent.length}` };
  };
  return {
    sendWhatsAppMessage: via('text'), sendInteractiveList: via('list'),
    sendInteractiveButtons: via('buttons'), sendLocation: via('location'),
    sendTypingIndicator: async () => undefined,
  };
});

let eph: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;
let drafts: typeof import('@/lib/inbox/drafts');
let processInboundMessage: typeof import('@/lib/whatsapp/inbound-processor')['processInboundMessage'];
let confirmationKey: typeof import('@/lib/whatsapp/agent/tools')['confirmationKey'];
let shopId: string; let otherShop: string; let pro: string; let srv: string;
const PHONE = '34612345678';
const ACTOR = 'user-recepcion';

/** Próximo día a las 10:00 UTC, siempre a más de 24 h. */
const slot = (h2 = 10) => {
  const d = new Date(Date.now() + 3 * 86_400_000);
  d.setUTCHours(h2, 0, 0, 0);
  return d;
};
const local = (d: Date) => d.toISOString().slice(0, 19);

beforeAll(async () => {
  neutraliseProviderCredentials();
  eph = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: eph.url, DIRECT_URL: eph.url }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(eph.url));
  h.db = prisma;
  drafts = await import('@/lib/inbox/drafts');
  ({ confirmationKey } = await import('@/lib/whatsapp/agent/tools'));
  ({ processInboundMessage } = await import('@/lib/whatsapp/inbound-processor'));

  const s = await prisma.shop.create({
    data: {
      name: 'Clínica Sol', country: 'ES', timezone: 'UTC', assistantSupervised: true,
      whatsappProvider: 'META', whatsappEnabled: true, subscriptionStatus: 'ACTIVE',
    } as any,
  });
  shopId = s.id;
  otherShop = (await prisma.shop.create({ data: { name: 'Otra', country: 'ES' } })).id;
  pro = (await prisma.professional.create({ data: { shopId, name: 'Dra. Ana' } })).id;
  srv = (await prisma.service.create({
    data: { shopId, name: 'Revisión', duration: 30, priceMinor: 5000, serviceType: 'CONSULTATION' },
  })).id;
  for (let d = 0; d < 7; d++) {
    await prisma.shopAvailability.create({ data: { shopId, dayOfWeek: d, startTime: '00:00', endTime: '23:59' } });
  }
});
afterAll(async () => { await disconnect?.(); eph?.drop(); });
beforeEach(async () => {
  h.sent = []; h.sendOk = true; h.model = async () => 'Claro, dime qué día te viene bien.';
  await prisma.assistantDraft.deleteMany();
  await prisma.inboxMessage.deleteMany();
  await prisma.chatHistory.deleteMany();
  await prisma.appointment.deleteMany();
  await prisma.client.deleteMany();
  await prisma.whatsAppConversation.deleteMany();
  // El paciente ya vio el resumen de esa cita en un mensaje anterior.
  await prisma.whatsAppConversation.create({ data: {
    shopId, phoneNumber: PHONE, stateJson: JSON.stringify({ collected: { confirmShown: confirmationKey(srv, pro, slot()) } }),
  } });
  await prisma.shop.update({ where: { id: shopId }, data: { assistantSupervised: true } });
});

let n = 0;
const text = (body: string) => ({ messages: [{ id: `in.${++n}`, from: PHONE, type: 'text', text: { body } }] });
const button = (id: string, title: string) => ({
  messages: [{ id: `in.${++n}`, from: PHONE, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } }],
});
const conv = () => prisma.whatsAppConversation.findFirstOrThrow({ where: { shopId } });
const open = async () => (await drafts.getOpenDraft(prisma, shopId, (await conv()).id))!;
const approve = (draftId: string, body?: string, now?: Date) =>
  drafts.approveDraft(prisma, { shopId, actorId: ACTOR }, draftId, { body }, now);

/** El modelo confirma el servicio por nombre y reserva. */
const books = (at: Date) => async (tools: any) => {
  await tools.lookup_service_by_name.execute({ clientText: 'revisión' });
  const r = await tools.create_appointment.execute({ serviceId: srv, dateTime: local(at), professionalId: pro, clientName: 'Marta' });
  expect(r.ok).toBe(true);
  return 'Listo, Marta: te esperamos.';
};

describe('sin aprobación no pasa nada', () => {
  it('guarda la respuesta como borrador y no la envía ni la da por dicha', async () => {
    expect(await processInboundMessage(text('hola'), shopId)).toBe('draft_pending');
    expect(h.sent).toEqual([]);
    expect((await open()).body).toContain('dime qué día');
    expect((await open()).body).toMatch(/\bIA\b/); // el aviso de IA va en el borrador
    await vi.waitFor(async () => expect(await prisma.chatHistory.count({ where: { role: 'user' } })).toBe(1));
    expect(await prisma.chatHistory.count({ where: { role: 'assistant' } })).toBe(0);
    expect(await prisma.inboxMessage.count({ where: { direction: 'outbound' } })).toBe(0);
  });

  it('proponer una cita no la crea', async () => {
    h.model = books(slot());
    await processInboundMessage(text('quiero una revisión'), shopId);
    expect(await prisma.appointment.count()).toBe(0);
    expect((await open()).actions).toEqual([expect.stringMatching(/^Crear cita: Revisión, .*Dra\. Ana.*Marta/)]);
  });

  it('proponer una cancelación no cancela', async () => {
    await processInboundMessage(text('hola'), shopId);
    const c = await prisma.client.create({ data: { shopId, phoneNumber: PHONE, name: 'Marta' } });
    const a = await prisma.appointment.create({ data: {
      shopId, professionalId: pro, serviceId: srv, clientId: c.id, clientName: 'Marta', clientWhatsApp: PHONE,
      startTime: slot(), endTime: new Date(slot().getTime() + 1_800_000),
    } });
    h.model = async (t) => { expect((await t.cancel_appointment.execute({ appointmentId: a.id })).ok).toBe(true); return 'Cancelada.'; };
    await processInboundMessage(text('cancela mi cita'), shopId);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('SCHEDULED');

    expect(await approve((await open()).id)).toMatchObject({ ok: true });
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('CANCELLED');
  });

  it('una urgencia se contesta al momento, sin esperar a nadie', async () => {
    expect(await processInboundMessage(text('me duele el pecho y no puedo respirar'), shopId)).toBe('sent');
    expect(h.sent).toHaveLength(1);
    expect(await prisma.assistantDraft.count()).toBe(0);
  });

  it('con el modo apagado responde como siempre', async () => {
    await prisma.shop.update({ where: { id: shopId }, data: { assistantSupervised: false } });
    h.model = books(slot());
    expect(await processInboundMessage(text('quiero una revisión'), shopId)).toBe('sent');
    expect(await prisma.appointment.count()).toBe(1);
    expect(await prisma.assistantDraft.count()).toBe(0);
  });
});

describe('aprobar', () => {
  it('crea la cita, envía el mensaje y lo registra', async () => {
    h.model = books(slot());
    await processInboundMessage(text('quiero una revisión'), shopId);
    const d = await open();
    expect(await approve(d.id)).toMatchObject({ ok: true });

    const [a] = await prisma.appointment.findMany();
    expect(a).toMatchObject({ startTime: slot(), clientName: 'Marta', source: 'whatsapp' });
    expect(h.sent).toEqual([expect.objectContaining({ kind: 'text', to: PHONE, body: d.body })]);
    expect(await prisma.inboxMessage.findFirst({ where: { direction: 'outbound' } })).toMatchObject({ actorKind: 'ai', body: d.body });
    expect(await prisma.chatHistory.findFirst({ where: { role: 'assistant' } })).toMatchObject({ content: d.body });
    expect(await prisma.assistantDraft.findUnique({ where: { id: d.id } })).toMatchObject({ status: 'SENT', decidedById: ACTOR });
    // El flujo de reserva terminó: el siguiente mensaje no hereda el servicio.
    expect(JSON.parse((await conv()).stateJson).collected.serviceId).toBeUndefined();
    expect((await conv()).controlMode).toBe('BOT');
  });

  it('dos personas a la vez: sale un solo mensaje y una sola cita', async () => {
    h.model = books(slot());
    await processInboundMessage(text('quiero una revisión'), shopId);
    const d = await open();
    const r = await Promise.all([approve(d.id), approve(d.id), approve(d.id)]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(h.sent).toHaveLength(1);
    expect(await prisma.appointment.count()).toBe(1);
  });

  it('el texto corregido es el que sale, y conserva el aviso de IA', async () => {
    await processInboundMessage(text('hola'), shopId);
    expect(await approve((await open()).id, 'Buenos días, ¿qué necesitas?')).toMatchObject({ ok: true });
    expect(h.sent[0].body).toContain('Buenos días, ¿qué necesitas?');
    expect(h.sent[0].body).toMatch(/\bIA\b/);
  });

  it('una lista con botones sigue siendo lista, con el aviso de IA dentro', async () => {
    h.model = async (t) => { await t.present_service_picker.execute({ bodyText: 'Elige un servicio:' }); return ''; };
    await processInboundMessage(text('quiero cita'), shopId);
    await approve((await open()).id);
    expect(h.sent[0]).toMatchObject({ kind: 'list' });
    expect(h.sent[0].body).toMatch(/\bIA\b[\s\S]*Elige un servicio:/);
  });

  it('si el horario se ocupó mientras tanto, no escribe al paciente y lo explica', async () => {
    h.model = books(slot());
    await processInboundMessage(text('quiero una revisión'), shopId);
    const c = await prisma.client.create({ data: { shopId, phoneNumber: '34699999999', name: 'Luis' } });
    await prisma.appointment.create({ data: {
      shopId, professionalId: pro, serviceId: srv, clientId: c.id, clientName: 'Luis', clientWhatsApp: '34699999999',
      startTime: slot(), endTime: new Date(slot().getTime() + 1_800_000),
    } });
    const r = await approve((await open()).id);
    expect(r).toMatchObject({ ok: false, code: 'ACTION_FAILED' });
    expect(h.sent).toEqual([]);
    expect((await open()).failureReason).toMatch(/ya está ocupado/);
  });

  it('si falla el envío se puede reintentar sin duplicar la cita', async () => {
    h.model = books(slot());
    await processInboundMessage(text('quiero una revisión'), shopId);
    const d = await open();
    h.sendOk = false;
    expect(await approve(d.id)).toMatchObject({ ok: false, code: 'SEND_FAILED' });
    expect((await open()).failureReason).toMatch(/agenda ya está actualizada/);
    h.sendOk = true;
    expect(await approve(d.id)).toMatchObject({ ok: true });
    expect(await prisma.appointment.count()).toBe(1);
    expect((await prisma.client.findFirstOrThrow()).visitCount).toBe(1);
  });

  it('pasadas 24 h no se puede enviar, y no toca la agenda', async () => {
    h.model = books(slot());
    await processInboundMessage(text('quiero una revisión'), shopId);
    const r = await approve((await open()).id, undefined, new Date(Date.now() + 25 * 3_600_000));
    expect(r).toMatchObject({ ok: false, code: 'WINDOW_CLOSED' });
    expect(await prisma.appointment.count()).toBe(0);
  });

  it('desde otra clínica no existe', async () => {
    await processInboundMessage(text('hola'), shopId);
    expect(await drafts.approveDraft(prisma, { shopId: otherShop, actorId: 'x' }, (await open()).id, {}))
      .toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('si la atiende otra persona, no', async () => {
    await processInboundMessage(text('hola'), shopId);
    const d = await open();
    await prisma.whatsAppConversation.updateMany({ data: { humanTakerId: 'otra', controlMode: 'HUMAN' } });
    expect(await approve(d.id)).toMatchObject({ ok: false, code: 'NOT_OWNER' });
  });

  it('un envío que se quedó a medias se marca como dudoso y se puede retomar', async () => {
    await processInboundMessage(text('hola'), shopId);
    const d = await open();
    await prisma.assistantDraft.update({ where: { id: d.id }, data: { status: 'SENDING', decidedAt: new Date() } });
    expect(await approve(d.id)).toMatchObject({ ok: false, code: 'CONFLICT' });
    await prisma.assistantDraft.update({ where: { id: d.id }, data: { decidedAt: new Date(Date.now() - 180_000) } });
    expect(await open()).toMatchObject({ uncertain: true });
    expect(await approve(d.id)).toMatchObject({ ok: true });
  });
});

describe('cuando el paciente sigue escribiendo', () => {
  it('el borrador nuevo sustituye al anterior, y el anterior ya no se puede aprobar', async () => {
    await processInboundMessage(text('hola'), shopId);
    const first = await open();
    h.model = async () => 'Segunda respuesta (IA).';
    await processInboundMessage(text('¿estáis?'), shopId);
    expect((await open()).body).toBe('Segunda respuesta (IA).');
    expect(await approve(first.id)).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await prisma.assistantDraft.count({ where: { status: 'PENDING' } })).toBe(1);
  });

  it('no pierde el servicio que ya había elegido con un botón', async () => {
    await processInboundMessage(button(`service:${srv}`, 'Revisión'), shopId);
    h.model = async (t) => {
      const r = await t.create_appointment.execute({ serviceId: srv, dateTime: local(slot()), professionalId: pro, clientName: 'Marta' });
      expect(r.ok).toBe(true);
      return 'Hecho (IA).';
    };
    await processInboundMessage(text('a las 10'), shopId);
    expect((await open()).actions).toHaveLength(1);
  });

  it('avisa si el borrador anterior proponía una cita que el nuevo ya no incluye', async () => {
    h.model = books(slot());
    await processInboundMessage(text('confirmo'), shopId);
    let seen = '';
    h.model = async (_t, system) => { seen = system; return 'De nada (IA).'; };
    await processInboundMessage(text('gracias'), shopId);
    expect(seen).toMatch(/NO ha visto[\s\S]*Crear cita: Revisión/);
    expect((await open()).dropped).toEqual([expect.stringMatching(/^Crear cita: Revisión/)]);
  });

  it('si una persona contesta, el borrador deja de estar pendiente', async () => {
    await processInboundMessage(text('hola'), shopId);
    const c = await conv();
    await drafts.supersedeDrafts(prisma, shopId, c.id);
    expect(await drafts.getOpenDraft(prisma, shopId, c.id)).toBeNull();
  });

  it('mientras se prepara la respuesta a un mensaje recién llegado, no se aprueba la vieja', async () => {
    await processInboundMessage(text('hola'), shopId);
    const d = await open();
    const { recordInboundMessage } = await import('@/lib/inbox/ingest');
    await recordInboundMessage(prisma, { shopId, conversationId: (await conv()).id, providerMessageId: 'x1', body: 'espera' });
    expect(await approve(d.id)).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await approve(d.id, undefined, new Date(Date.now() + 90_000))).toMatchObject({ ok: true });
  });
});

describe('descartar y listar', () => {
  it('descartar no envía ni reserva', async () => {
    h.model = books(slot());
    await processInboundMessage(text('quiero una revisión'), shopId);
    const d = await open();
    expect(await drafts.discardDraft(prisma, { shopId, actorId: ACTOR }, d.id)).toMatchObject({ ok: true });
    expect(h.sent).toEqual([]);
    expect(await prisma.appointment.count()).toBe(0);
    expect(await approve(d.id)).toMatchObject({ ok: false, code: 'CONFLICT' });
  });

  it('la bandeja las marca y las filtra', async () => {
    const { listConversations } = await import('@/lib/inbox/queries');
    await prisma.whatsAppConversation.create({ data: { shopId, phoneNumber: '34600000000', stateJson: '{}' } });
    await processInboundMessage(text('hola'), shopId);
    const list = (filter?: any) => listConversations(prisma, { shopId, userId: ACTOR }, { filter });
    expect((await list()).map((c) => c.hasDraft).sort()).toEqual([false, true]);
    expect((await list('needs_approval')).map((c) => c.phoneNumber)).toEqual([PHONE]);
  });

  it('borrar los datos de un paciente borra sus borradores', async () => {
    const { eraseSubjectData } = await import('@/lib/privacy/subject-rights');
    const c = await prisma.client.create({ data: { shopId, phoneNumber: PHONE, name: 'Marta' } });
    await processInboundMessage(text('hola'), shopId);
    await eraseSubjectData(prisma, { shopId } as any, c.id);
    expect(await prisma.assistantDraft.count()).toBe(0);
  });
});
