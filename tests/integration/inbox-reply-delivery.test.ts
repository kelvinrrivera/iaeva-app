/**
 * Lo que escribe el equipo en la bandeja llega a WhatsApp.
 *
 * Se guardaba y se mostraba como enviado, pero se quedaba en la cola: el texto viajaba con
 * otro nombre y el envío se descartaba. Aquí se llama a la ruta de verdad y se mira qué sale.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import { NextRequest } from 'next/server';
import { createEphemeralDatabase, createTestPrismaClient, neutraliseProviderCredentials, type EphemeralDatabase } from './setup';

const h = vi.hoisted(() => ({ prisma: null as unknown as PrismaClient }));
vi.mock('@/lib/db', () => ({ get prisma() { return h.prisma; } }));
vi.mock('@/lib/database', () => ({ get db() { return h.prisma; } }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }) }));
vi.mock('@/lib/supabase/server', () => ({ createRouteHandlerClient: async () => ({}) }));
vi.mock('@/lib/auth/session-user', () => ({ verifiedSessionUser: async () => ({ id: 'lola', email: 'lola@x.test', phone: '' }) }));
vi.mock('@/lib/security/shop-secrets', async (orig) => ({ ...(await orig<object>()), decryptShopSecrets: (s: unknown) => s }));

import { POST } from '@/app/api/inbox/conversations/[id]/reply/route';

const PHONE = '34600111222';
let edb: EphemeralDatabase;
let disconnect: () => Promise<void>;
let shop: string;
let conv: string;
let sent: { url: string; body: Record<string, unknown> | FormData }[];
let answer: (url: string) => { status: number; body: unknown };

beforeAll(async () => {
  neutraliseProviderCredentials();
  edb = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: edb.url, DIRECT_URL: edb.url }, stdio: ['ignore', 'pipe', 'pipe'] });
  const c = createTestPrismaClient(edb.url);
  h.prisma = c.prisma; disconnect = c.disconnect;
  shop = (await c.prisma.shop.create({ data: { name: 'Clínica', plan: 'TEAM', whatsappProvider: 'META', metaAccessToken: 'tok', metaPhoneNumberId: '99' } })).id;
  await c.prisma.user.create({ data: { id: 'lola', email: 'lola@x.test', name: 'Lola' } });
  await c.prisma.membership.create({ data: { userId: 'lola', shopId: shop, role: 'RECEPTIONIST' } });
}, 120_000);
afterAll(async () => { await disconnect?.(); edb?.drop(); });

beforeEach(async () => {
  await h.prisma.outboxMessage.deleteMany({});
  await h.prisma.inboxMessage.deleteMany({});
  await h.prisma.whatsAppConversation.deleteMany({});
  await h.prisma.whatsAppTemplate.deleteMany({});
  // Sin ficha de paciente: quien escribe por primera vez también espera respuesta.
  conv = (await h.prisma.whatsAppConversation.create({ data: { shopId: shop, phoneNumber: PHONE, stateJson: '{}' } })).id;
  await inbound(1);
  sent = [];
  answer = (url) => ({ status: 200, body: url.endsWith('/media') ? { id: '777' } : { messages: [{ id: 'wamid.X' }] } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, body: init.body instanceof FormData ? init.body : JSON.parse(String(init.body)) });
    const a = answer(url);
    return new Response(JSON.stringify(a.body), { status: a.status });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const inbound = async (hoursAgo: number) => {
  await h.prisma.inboxMessage.deleteMany({ where: { conversationId: conv } });
  await h.prisma.inboxMessage.create({ data: { shopId: shop, conversationId: conv, actorKind: 'patient', direction: 'inbound', body: 'Hola', createdAt: new Date(Date.now() - hoursAgo * 3_600_000), updatedAt: new Date() } });
};
const send = async (body: BodyInit) => {
  const res = await POST(new NextRequest(`https://app.test/api/inbox/conversations/${conv}/reply`, { method: 'POST', body } as never), { params: Promise.resolve({ id: conv }) });
  return { status: res.status, json: await res.json() };
};
const text = (body: string, extra = {}, clientMessageId = 'a1') => send(JSON.stringify({ body, clientMessageId, ...extra }));
const file = (name: string, content: Uint8Array | string, extra: Record<string, string> = {}) => {
  const f = new FormData();
  f.set('file', new File([content as BlobPart], name));
  f.set('clientMessageId', 'f1');
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return send(f);
};
const outgoing = () => h.prisma.inboxMessage.findMany({ where: { conversationId: conv, direction: 'outbound' } });

describe('texto', () => {
  it('sale en el momento y queda con el id de WhatsApp, para poder recibir el «leído»', async () => {
    expect((await text('Te esperamos')).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({ to: PHONE, type: 'text', text: { body: 'Te esperamos' } });
    expect(await outgoing()).toMatchObject([{ deliveryStatus: 'sent', providerMessageId: 'wamid.X' }]);
    expect(await h.prisma.outboxMessage.findFirst()).toMatchObject({ status: 'sent' });
  });
  it('repetir la misma petición no lo manda dos veces', async () => {
    await text('Te esperamos');
    expect((await text('Te esperamos')).json).toMatchObject({ duplicate: true });
    expect(sent).toHaveLength(1);
  });
  it('si WhatsApp lo rechaza, no se muestra como enviado', async () => {
    answer = () => ({ status: 400, body: { error: { message: 'no', code: 131026 } } });
    await text('Te esperamos');
    const [m] = await outgoing();
    expect(m.deliveryStatus).toBe('failed');
    expect(m.failureReason).toBeTruthy();
    expect(await h.prisma.outboxMessage.findFirst()).toMatchObject({ status: 'blocked' });
  });
  it('pasadas 24 h sale la plantilla aprobada, sin variables vacías', async () => {
    await inbound(30);
    await h.prisma.whatsAppTemplate.create({ data: { shopId: shop, name: 'retomar', language: 'es', category: 'UTILITY', status: 'APPROVED', purpose: 'conversation_followup', bodyText: 'Hola de nuevo' } });
    expect((await text('x', { purpose: 'conversation_followup' })).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({ type: 'template', template: { name: 'retomar' } });
    expect((sent[0].body as { template: object }).template).not.toHaveProperty('components');
    expect(await outgoing()).toMatchObject([{ body: 'Hola de nuevo', providerMessageId: 'wamid.X' }]);
  });
});

describe('archivos', () => {
  it('un PDF se sube y se envía con su nombre y su texto', async () => {
    expect((await file('receta.pdf', '%PDF-1.7', { body: 'Tu receta' })).status).toBe(200);
    expect(sent.map((s) => s.url.split('/').pop())).toEqual(['media', 'messages']);
    expect(sent[1].body).toMatchObject({ type: 'document', document: { id: '777', filename: 'receta.pdf', caption: 'Tu receta' } });
    expect(await outgoing()).toMatchObject([{ body: 'Tu receta', mediaRef: '777', mediaType: 'application/pdf', providerMessageId: 'wamid.X' }]);
  });
  it('una nota de voz sale como nota de voz', async () => {
    await file('nota.ogg', 'OggS....', { voice: '1', body: 'se ignora' });
    expect(sent[1].body).toMatchObject({ type: 'audio', audio: { id: '777', voice: true } });
    expect(await outgoing()).toMatchObject([{ body: null, mediaType: 'audio/ogg' }]);
  });
  it('si no se puede subir, no queda rastro ni se toma la conversación', async () => {
    answer = () => ({ status: 400, body: {} });
    const r = await file('receta.pdf', '%PDF-1.7');
    expect(r.status).toBe(502);
    expect(r.json.detail).toMatch(/no aceptó el archivo/);
    expect(await outgoing()).toEqual([]);
    expect(await h.prisma.whatsAppConversation.findUnique({ where: { id: conv } })).toMatchObject({ humanTakerId: null, controlMode: 'BOT' });
  });
  it.each([['x.html', '<script>'], ['x.pdf', 'MZ programa'], ['grande.pdf', '%PDF' + 'a'.repeat(4 * 1024 * 1024)]])('rechaza %s sin subir nada', async (name, content) => {
    expect([400, 413]).toContain((await file(name, content)).status);
    expect(sent).toEqual([]);
  });
  it('pasadas 24 h lo explica y no sube nada', async () => {
    await inbound(30);
    expect((await file('receta.pdf', '%PDF-1.7')).status).toBe(422);
    expect(sent).toEqual([]);
  });
});
