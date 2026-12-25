/**
 * Qué ve cada rol, llamando a las rutas de verdad contra PostgreSQL.
 *
 * Un profesional veía la agenda, los pacientes y las conversaciones de toda la clínica. Aquí
 * hay dos profesionales con un paciente cada uno: nada de Beto (paciente de Paz) puede
 * aparecer en la sesión de Gil.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient, Role } from '@prisma/client';
import { NextRequest } from 'next/server';
import { createEphemeralDatabase, createTestPrismaClient, neutraliseProviderCredentials, type EphemeralDatabase } from './setup';

const h = vi.hoisted(() => ({ prisma: null as unknown as PrismaClient, user: 'gil', view: '' }));
vi.mock('@/lib/db', () => ({ get prisma() { return h.prisma; } }));
vi.mock('@/lib/database', () => ({ get db() { return h.prisma; } }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (h.view && n === 'iaeva_view_as' ? { value: h.view } : undefined), getAll: () => [], set: () => {} }) }));
vi.mock('@/lib/supabase/server', () => ({ createRouteHandlerClient: async () => ({}) }));
vi.mock('@/lib/auth/session-user', () => ({ verifiedSessionUser: async () => ({ id: h.user, email: `${h.user}@x.test`, phone: '' }) }));
vi.mock('@/lib/integrations/google-calendar', () => ({ pushAppointmentToCalendar: async () => {}, deleteAppointmentFromCalendar: async () => {} }));
vi.mock('@/lib/whatsapp/owner-notifier', () => ({ notifyOwnerNewBooking: async () => {}, notifyOwnerCancellation: async () => {} }));
vi.mock('@/lib/whatsapp/sender', async (orig) => ({ ...(await orig<object>()), sendTemplateByPurpose: async () => ({ ok: true }) }));

import * as appointments from '@/app/api/appointments/route';
import * as appointment from '@/app/api/appointments/[id]/route';
import * as clients from '@/app/api/clients/route';
import * as client from '@/app/api/clients/[id]/route';
import * as consent from '@/app/api/clients/[id]/consent/route';
import * as waitingRoom from '@/app/api/waiting-room/route';
import * as upcoming from '@/app/api/dashboard/upcoming/route';
import * as atRisk from '@/app/api/dashboard/at-risk/route';
import * as shopRoute from '@/app/api/shop/route';
import * as conversations from '@/app/api/inbox/conversations/route';
import * as messages from '@/app/api/inbox/conversations/[id]/messages/route';
import * as context from '@/app/api/inbox/conversations/[id]/context/route';
import * as control from '@/app/api/whatsapp/conversations/[phone]/control/route';
import * as blocks from '@/app/api/availability/blocks/route';
import * as hours from '@/app/api/availability/settings/route';
import * as assignments from '@/app/api/memberships/assignments/route';
import * as waitlist from '@/app/api/waitlist/route';
import * as faqs from '@/app/api/knowledge/faqs/route';
import * as proposals from '@/app/api/knowledge/proposals/route';
import * as health from '@/app/api/whatsapp/health/route';
import * as botConfig from '@/app/api/chatbot/config/route';
import * as botSchedule from '@/app/api/whatsapp/bot-schedule/route';
import * as playground from '@/app/api/chat/playground/route';
import * as finance from '@/app/api/finance/summary/route';
import * as analytics from '@/app/api/chatbot/analytics/route';
import * as invitations from '@/app/api/team/invitations/route';
import * as member from '@/app/api/team/members/[id]/route';
import { acceptInvitation, ensureProfessional } from '@/lib/team/invitation-service';
import { viewAsValue } from '@/lib/auth/view-as';

const PHONE = { ana: '18095550101', beto: '18095550202', nuevo: '18095550303' };
let edb: EphemeralDatabase;
let disconnect: () => Promise<void>;
let shop: string;
const id: Record<string, string> = {};

type Handler = (req: never, ctx: never) => Promise<Response>;
async function call(handler: unknown, path: string, opts: { method?: string; body?: unknown; params?: Record<string, string> } = {}) {
  const req = new NextRequest(`https://app.test${path}`, { method: opts.method ?? 'GET', ...(opts.body ? { body: JSON.stringify(opts.body) } : {}) });
  const res = await (handler as Handler)(req as never, { params: Promise.resolve(opts.params ?? {}) } as never);
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) };
}
const as = (user: string, view = '') => { h.user = user; h.view = view; };

beforeAll(async () => {
  neutraliseProviderCredentials();
  edb = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: edb.url, DIRECT_URL: edb.url }, stdio: ['ignore', 'pipe', 'pipe'] });
  const c = createTestPrismaClient(edb.url);
  h.prisma = c.prisma; disconnect = c.disconnect;
  const p = c.prisma;
  shop = (await p.shop.create({ data: { name: 'Clínica', country: 'DO', plan: 'TEAM' } })).id;
  for (const [user, role] of [['gil', 'PROFESSIONAL'], ['paz', 'PROFESSIONAL'], ['suelto', 'PROFESSIONAL'], ['lola', 'RECEPTIONIST'], ['jefa', 'ORG_ADMIN']] as [string, Role][]) {
    await p.user.create({ data: { id: user, email: `${user}@x.test`, name: user } });
    await p.membership.create({ data: { userId: user, shopId: shop, role } });
  }
  id.gil = (await p.professional.create({ data: { shopId: shop, name: 'Dra. Gil', userId: 'gil' } })).id;
  id.paz = (await p.professional.create({ data: { shopId: shop, name: 'Dr. Paz', userId: 'paz' } })).id;
  id.service = (await p.service.create({ data: { shopId: shop, name: 'Revisión', priceMinor: 100, duration: 30, serviceType: 'CONSULTATION' } })).id;
  await p.shopAvailability.create({ data: { shopId: shop, dayOfWeek: 3, startTime: '08:00', endTime: '18:00' } });
  // Ana está guardada con el formato antiguo; en WhatsApp escribe con prefijo.
  id.ana = (await p.client.create({ data: { shopId: shop, name: 'Ana', phoneNumber: '809-555-0101', notes: 'NOTA-ANA', debtAmountMinor: 777 } })).id;
  id.beto = (await p.client.create({ data: { shopId: shop, name: 'Beto', phoneNumber: PHONE.beto, notes: 'NOTA-BETO', debtAmountMinor: 777 } })).id;
  // En unas horas, para que salga también en la sala de espera de hoy cuando toque.
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000);
  const cita = (who: 'ana' | 'beto', pro: string, start: Date, clientWhatsApp: string) => p.appointment.create({
    data: { shopId: shop, clientId: id[who], clientName: who === 'ana' ? 'Ana' : 'Beto', clientWhatsApp, professionalId: pro, serviceId: id.service, startTime: start, endTime: new Date(start.getTime() + 1_800_000), notes: `cita de ${who}` },
  });
  id.citaAna = (await cita('ana', id.gil, at(0.1), '809-555-0101')).id;
  id.citaBeto = (await cita('beto', id.paz, at(0.1), PHONE.beto)).id;
  for (const k of ['ana', 'beto', 'nuevo'] as const) {
    id[`conv_${k}`] = (await p.whatsAppConversation.create({ data: { shopId: shop, phoneNumber: PHONE[k], stateJson: '{}' } })).id;
    await p.inboxMessage.create({ data: { shopId: shop, conversationId: id[`conv_${k}`], actorKind: 'patient', direction: 'inbound', body: `mensaje de ${k}`, updatedAt: new Date() } });
  }
  id.bloqueoPaz = (await p.timeBlock.create({ data: { professionalId: id.paz, name: 'Vacaciones', type: 'VACATION', startTime: at(100), endTime: at(101) } })).id;
  const plan = await p.membershipPlan.create({ data: { shopId: shop, name: 'Bono', totalServices: 5, priceMinor: 100 } });
  for (const k of ['ana', 'beto']) await p.clientMembership.create({ data: { shopId: shop, clientId: id[k], planId: plan.id, servicesRemaining: 5 } });
}, 120_000);

afterAll(async () => { await disconnect?.(); edb?.drop(); });
beforeEach(() => as('gil'));

const reads: [string, unknown, string][] = [
  ['agenda', appointments.GET, '/api/appointments'],
  ['pacientes', clients.GET, '/api/clients'],
  ['sala de espera', waitingRoom.GET, '/api/waiting-room'],
  ['próximas', upcoming.GET, '/api/dashboard/upcoming'],
  ['en riesgo', atRisk.GET, '/api/dashboard/at-risk'],
  ['clínica', shopRoute.GET, '/api/shop'],
  ['conversaciones', conversations.GET, '/api/inbox/conversations'],
  ['bonos', assignments.GET, '/api/memberships/assignments'],
];

describe('profesional: solo lo suyo', () => {
  it.each(reads)('%s: nada del paciente ni del compañero', async (_n, handler, path) => {
    const r = await call(handler, path);
    expect(r.status).toBe(200);
    expect(r.text).not.toMatch(/beto|18095550202|18095550303|Paz/i);
  });

  it('sí ve a su paciente en agenda, pacientes y conversaciones, aunque su ficha tenga el formato antiguo', async () => {
    expect((await call(appointments.GET, '/api/appointments')).json).toHaveLength(1);
    expect((await call(clients.GET, '/api/clients')).json).toMatchObject({ total: 1, clients: [{ name: 'Ana' }] });
    expect((await call(conversations.GET, '/api/inbox/conversations')).json.conversations.map((c: { id: string }) => c.id)).toEqual([id.conv_ana]);
  });

  it('pedir las citas de otro por parámetro no las da', async () => {
    expect((await call(appointments.GET, `/api/appointments?professionalId=${id.paz}`)).json).toEqual([]);
    expect((await call(appointments.GET, `/api/appointments?clientId=${id.beto}`)).json).toEqual([]);
  });

  it('con el id de lo ajeno, responde como si no existiera y no cambia nada', async () => {
    const beto = { params: { id: id.beto } };
    expect((await call(client.GET, `/api/clients/${id.beto}`, beto)).status).toBe(404);
    expect((await call(client.PATCH, `/api/clients/${id.beto}`, { ...beto, method: 'PATCH', body: { name: 'X' } })).status).toBe(404);
    expect((await call(consent.GET, `/api/clients/${id.beto}/consent`, beto)).status).toBe(404);
    expect((await call(appointment.PATCH, `/api/appointments/${id.citaBeto}`, { method: 'PATCH', params: { id: id.citaBeto }, body: { status: 'CANCELLED' } })).status).toBe(404);
    expect((await call(messages.GET, '/api/inbox/conversations/x/messages', { params: { id: id.conv_beto } })).status).not.toBe(200);
    expect((await call(context.GET, '/api/inbox/conversations/x/context', { params: { id: id.conv_beto } })).status).toBe(403);
    expect((await call(blocks.GET, `/api/availability/blocks?professionalId=${id.paz}`)).status).toBe(404);
    expect((await call(blocks.DELETE, `/api/availability/blocks?id=${id.bloqueoPaz}`, { method: 'DELETE' })).status).toBe(404);
    expect((await call(hours.POST, '/api/availability/settings', { method: 'POST', body: { professionalId: id.paz, schedules: [] } })).status).toBe(403);
    expect(await h.prisma.appointment.findUnique({ where: { id: id.citaBeto } })).toMatchObject({ status: 'SCHEDULED' });
    expect(await h.prisma.client.findUnique({ where: { id: id.beto } })).toMatchObject({ name: 'Beto' });
    expect(await h.prisma.timeBlock.count({ where: { id: id.bloqueoPaz } })).toBe(1);
  });

  it('no puede tomar una conversación ajena para ganarse el acceso', async () => {
    const r = await call(control.POST, `/api/whatsapp/conversations/${PHONE.beto}/control`, { method: 'POST', params: { phone: PHONE.beto }, body: { action: 'take' } });
    expect(r.status).toBe(404);
    expect((await h.prisma.whatsAppConversation.findUnique({ where: { id: id.conv_beto } }))?.humanTakerId).toBeNull();
  });

  it('una conversación que le asignan sí la ve, y al quitársela deja de verla', async () => {
    const taker = (humanTakerId: string | null) => h.prisma.whatsAppConversation.update({ where: { id: id.conv_nuevo }, data: { humanTakerId } });
    const read = () => call(messages.GET, '/api/inbox/conversations/x/messages', { params: { id: id.conv_nuevo } });
    await taker('gil');
    expect((await read()).status).toBe(200);
    await taker(null);
    expect((await read()).status).not.toBe(200);
  });

  it('no agenda a nombre de otro profesional', async () => {
    const r = await call(appointments.POST, '/api/appointments', { method: 'POST', body: {
      clientName: 'Eva', clientWhatsApp: '18095550404', serviceId: id.service, professionalId: id.paz,
      startTime: new Date(Date.now() + 90 * 3_600_000).toISOString(), endTime: new Date(Date.now() + 91 * 3_600_000).toISOString(),
    } });
    expect(r.status).toBe(404);
  });

  it('sin enlazar a la agenda no ve nada (falla cerrado)', async () => {
    as('suelto');
    for (const [, handler, path] of reads) expect((await call(handler, path)).text).not.toMatch(/ana"|beto|1809555/i);
  });

  it('las cifras del asistente y la lista de espera no son suyas', async () => {
    expect((await call(analytics.GET, '/api/chatbot/analytics')).status).toBe(403);
    expect((await call(waitlist.GET, '/api/waitlist')).status).toBe(403);
  });
});

describe('bandeja: filtro por profesional', () => {
  const list = async (professional: string) =>
    (await call(conversations.GET, `/api/inbox/conversations?professional=${professional}`)).json.conversations.map((c: { id: string }) => c.id);

  it.each(['lola', 'jefa'])('%s ve las de cada profesional y las de quien aún no tiene cita', async (user) => {
    as(user);
    // Ana está en la agenda con el formato antiguo y escribe con prefijo: sí tiene cita.
    expect(await list(id.gil)).toEqual([id.conv_ana]);
    expect(await list(id.paz)).toEqual([id.conv_beto]);
    expect(await list('none')).toEqual([id.conv_nuevo]);
    expect(await list('de-otra-clinica')).toEqual([]);
  });

  it('incluye las que ese profesional atiende sin haberle dado cita', async () => {
    as('lola');
    const taker = (humanTakerId: string | null) => h.prisma.whatsAppConversation.update({ where: { id: id.conv_nuevo }, data: { humanTakerId } });
    await taker('gil');
    expect((await list(id.gil)).sort()).toEqual([id.conv_ana, id.conv_nuevo].sort());
    await taker(null);
  });

  it('se combina con los demás filtros', async () => {
    as('lola');
    const r = await call(conversations.GET, `/api/inbox/conversations?professional=${id.gil}&filter=waiting_human`);
    expect(r.json.conversations).toEqual([]);
  });

  it('a un profesional no le abre las de otro', async () => {
    for (const p of [id.paz, 'none']) expect(await list(p)).toEqual([id.conv_ana]);
  });
});

describe('abrir la conversación de un paciente desde su ficha, la agenda o la sala de espera', () => {
  const open = (phone: unknown) => call(conversations.POST, '/api/inbox/conversations', { method: 'POST', body: { phone } });
  const total = () => h.prisma.whatsAppConversation.count({ where: { shopId: shop } });

  it('continúa la que ya existe, aunque la ficha tenga el formato antiguo', async () => {
    as('lola');
    const before = await total();
    expect((await open('809-555-0101')).json).toEqual({ id: id.conv_ana });
    expect(await total()).toBe(before);
  });

  it('si nunca escribió, crea una sola con el número de WhatsApp', async () => {
    as('lola');
    await h.prisma.client.create({ data: { shopId: shop, name: 'Eva', phoneNumber: '809-555-0404' } });
    const [a, b] = [await open('809-555-0404'), await open('+1 809 555 0404')];
    expect(a.status).toBe(200);
    expect(b.json.id).toBe(a.json.id);
    expect(await h.prisma.whatsAppConversation.findUnique({ where: { id: a.json.id } })).toMatchObject({ phoneNumber: '18095550404', controlMode: 'BOT', humanTakerId: null });
    // Y se puede abrir en la bandeja.
    expect((await call(messages.GET, `/api/inbox/conversations/${a.json.id}/messages`, { params: { id: a.json.id } })).json.messages).toEqual([]);
    await h.prisma.whatsAppConversation.delete({ where: { id: a.json.id } });
    await h.prisma.client.deleteMany({ where: { shopId: shop, name: 'Eva' } });
  });

  it('un número que no es de la clínica, uno inválido o vacío no crean nada', async () => {
    as('jefa');
    const before = await total();
    expect((await open('18095559999')).status).toBe(404);
    expect((await open('123')).status).toBe(422);
    expect((await open(undefined)).status).toBe(400);
    expect(await total()).toBe(before);
  });

  it('un profesional abre la de su paciente, no la de otro', async () => {
    expect((await open('809-555-0101')).json).toEqual({ id: id.conv_ana });
    expect((await open(PHONE.beto)).status).toBe(404);
    // Tampoco si el paciente ajeno aún no tiene conversación: no se crea.
    await h.prisma.client.create({ data: { shopId: shop, name: 'Leo', phoneNumber: '18095550505' } });
    const before = await total();
    expect((await open('18095550505')).status).toBe(404);
    expect(await total()).toBe(before);
    await h.prisma.client.deleteMany({ where: { shopId: shop, name: 'Leo' } });
  });
});

describe('el asistente de WhatsApp es de quien gestiona la clínica', () => {
  const routes: [string, unknown, string, string][] = [
    ['respuestas', faqs.GET, '/api/knowledge/faqs', 'GET'],
    ['preguntas sin respuesta', proposals.GET, '/api/knowledge/proposals', 'GET'],
    ['estado de la conexión', health.GET, '/api/whatsapp/health', 'GET'],
    ['configuración', botConfig.GET, '/api/chatbot/config', 'GET'],
    ['horario del asistente', botSchedule.GET, '/api/whatsapp/bot-schedule', 'GET'],
    ['simulador', playground.POST, '/api/chat/playground', 'POST'],
  ];
  it.each(routes)('%s: ni profesional ni recepción', async (_n, handler, path, method) => {
    for (const user of ['gil', 'lola']) {
      as(user);
      expect((await call(handler, path, { method, ...(method === 'POST' ? { body: {} } : {}) })).status).toBe(403);
    }
  });
  it('el administrador sí', async () => {
    as('jefa');
    for (const [, handler, path] of routes.slice(0, 5)) expect((await call(handler, path)).status).toBe(200);
  });
});

describe('«Ver como» profesional', () => {
  it('el administrador ve la agenda del profesional elegido, y la de nadie si es de otra clínica', async () => {
    as('jefa', viewAsValue('PROFESSIONAL', 'jefa', shop, id.paz));
    expect((await call(appointments.GET, '/api/appointments')).json.map((a: { id: string }) => a.id)).toEqual([id.citaBeto]);
    as('jefa', viewAsValue('PROFESSIONAL', 'jefa', shop, 'otro'));
    expect((await call(appointments.GET, '/api/appointments')).json).toEqual([]);
    as('jefa');
    expect((await call(appointments.GET, '/api/appointments')).json).toHaveLength(2);
  });
});

describe('recepción: toda la agenda, lo mínimo de cada paciente', () => {
  beforeEach(() => as('lola'));

  it('ve a todos en agenda, pacientes, sala de espera y conversaciones, sin notas ni deuda', async () => {
    for (const [, handler, path] of reads.slice(0, 3)) {
      const r = await call(handler, path);
      expect(r.text).toMatch(/Ana/);
      expect(r.text).toMatch(/Beto/);
      expect(r.text).not.toMatch(/NOTA-|777|debtAmount/);
    }
    expect((await call(conversations.GET, '/api/inbox/conversations')).json.conversations).toHaveLength(3);
  });

  it('la ficha trae contacto y citas, y nada más', async () => {
    const r = await call(client.GET, `/api/clients/${id.ana}`, { params: { id: id.ana } });
    expect(r.json).toMatchObject({ client: { name: 'Ana' }, chatHistory: [], memberships: [], conversationNotes: [] });
    expect(r.json.appointments).toHaveLength(1);
    expect(r.text).not.toMatch(/NOTA-|777|priceMinor/);
  });

  it('corrige el teléfono o el nombre, pero no las notas', async () => {
    const patch = (body: unknown) => call(client.PATCH, `/api/clients/${id.beto}`, { method: 'PATCH', params: { id: id.beto }, body });
    const ok = await patch({ name: 'Beto R.' });
    expect(ok.status).toBe(200);
    expect(ok.text).not.toMatch(/NOTA-/);
    expect((await patch({ notes: 'x' })).status).toBe(403);
    await patch({ name: 'Beto' });
  });

  it('agenda y cancela para cualquier profesional, pero no borra', async () => {
    // Un miércoles a las 11:00 de Santo Domingo, con más de una semana de margen.
    const start = new Date(Date.now() + 8 * 86_400_000);
    start.setUTCDate(start.getUTCDate() + ((3 - start.getUTCDay() + 7) % 7));
    start.setUTCHours(15, 0, 0, 0);
    const r = await call(appointments.POST, '/api/appointments', { method: 'POST', body: {
      clientName: 'Ana', clientWhatsApp: PHONE.ana, serviceId: id.service, professionalId: id.paz,
      startTime: start.toISOString(), endTime: new Date(start.getTime() + 1_800_000).toISOString(),
    } });
    expect([r.status, r.json.error]).toEqual([201, undefined]);
    expect(r.text).not.toMatch(/NOTA-|777/);
    const one = { params: { id: r.json.id } };
    expect((await call(appointment.DELETE, `/api/appointments/${r.json.id}`, { ...one, method: 'DELETE' })).status).toBe(403);
    expect((await call(appointment.PATCH, `/api/appointments/${r.json.id}`, { ...one, method: 'PATCH', body: { status: 'CANCELLED' } })).status).toBe(200);
    await h.prisma.appointment.delete({ where: { id: r.json.id } });
  });

  it('bonos: solo los del paciente al que cobra', async () => {
    expect((await call(assignments.GET, '/api/memberships/assignments')).status).toBe(400);
    expect((await call(assignments.GET, `/api/memberships/assignments?clientId=${id.ana}`)).json.assignments).toHaveLength(1);
  });

  it('403 en lo que no es suyo', async () => {
    expect((await call(finance.GET, '/api/finance/summary')).status).toBe(403);
    expect((await call(analytics.GET, '/api/chatbot/analytics')).status).toBe(403);
    expect((await call(upcoming.GET, '/api/dashboard/upcoming')).status).toBe(403);
    expect((await call(hours.POST, '/api/availability/settings', { method: 'POST', body: { professionalId: id.paz, schedules: [] } })).status).toBe(403);
    expect((await call(shopRoute.PUT, '/api/shop', { method: 'PUT', body: { name: 'X' } })).status).toBe(403);
  });
});

it('al pasar a alguien a profesional se le enlaza con su agenda, sin duplicarla', async () => {
  const suelta = await h.prisma.professional.create({ data: { shopId: shop, name: 'Dra. Lola' } });
  await ensureProfessional(h.prisma, { shopId: shop, userId: 'lola', knownAs: 'lola', name: 'lola' });
  await ensureProfessional(h.prisma, { shopId: shop, userId: 'lola', knownAs: 'lola', name: 'lola' });
  expect(await h.prisma.professional.findMany({ where: { shopId: shop, userId: 'lola' }, select: { id: true } })).toEqual([{ id: suelta.id }]);
});

describe('plan Consulta: una persona atiende y puede dar acceso a su recepción', () => {
  let solo: string;
  const invite = (role: string, email: string) =>
    call(invitations.POST, '/api/team/invitations', { method: 'POST', body: { name: 'Sara Secretaria', role, email } });

  beforeAll(async () => {
    solo = (await h.prisma.shop.create({ data: { name: 'Consulta', country: 'DO', plan: 'SOLO' } })).id;
    for (const u of ['doc', 'sara', 'otra']) await h.prisma.user.create({ data: { id: u, email: `${u}@x.test`, name: u } });
    id.doc = (await h.prisma.membership.create({ data: { userId: 'doc', shopId: solo, role: 'ORG_ADMIN' } })).id;
  });
  beforeEach(() => as('doc'));

  it('invita a recepción, que entra con ese rol y sin aparecer en la agenda', async () => {
    const r = await invite('RECEPTIONIST', 'sara@x.test');
    expect([r.status, r.json.error]).toEqual([201, undefined]);
    const { code } = await h.prisma.invitation.findFirstOrThrow({ where: { shopId: solo, email: 'sara@x.test' } });
    expect(await acceptInvitation(h.prisma, { code, userId: 'sara', userEmail: 'sara@x.test' })).toMatchObject({ ok: true, role: 'RECEPTIONIST' });
    expect(await h.prisma.professional.count({ where: { shopId: solo } })).toBe(0);
    as('sara');
    expect((await call(appointments.GET, '/api/appointments')).status).toBe(200);
    expect((await call(finance.GET, '/api/finance/summary')).status).toBe(403);
  });

  it.each(['PROFESSIONAL', 'TEAM_LEADER', 'ORG_ADMIN'])('no admite invitar como %s', async (role) => {
    expect((await invite(role, 'otra@x.test')).status).toBe(403);
    expect(await h.prisma.invitation.count({ where: { email: 'otra@x.test' } })).toBe(0);
  });

  it('una invitación creada con un plan mayor no se salta el límite al aceptarla', async () => {
    await h.prisma.invitation.create({ data: { code: 'vieja', shopId: solo, role: 'TEAM_LEADER', expiresAt: new Date(Date.now() + 3_600_000) } });
    expect(await acceptInvitation(h.prisma, { code: 'vieja', userId: 'otra' })).toMatchObject({ ok: false, httpStatus: 403 });
  });

  it('tampoco cambiando después el rol de recepción', async () => {
    const sara = await h.prisma.membership.findFirstOrThrow({ where: { shopId: solo, userId: 'sara' } });
    const r = await call(member.PATCH, `/api/team/members/${sara.id}`, { method: 'PATCH', params: { id: sara.id }, body: { role: 'PROFESSIONAL' } });
    expect(r.status).toBe(403);
  });

  it('el único administrador no puede quitarse el puesto ni borrarse', async () => {
    const one = { params: { id: id.doc } };
    expect((await call(member.PATCH, `/api/team/members/${id.doc}`, { ...one, method: 'PATCH', body: { role: 'RECEPTIONIST' } })).status).toBe(409);
    expect((await call(member.DELETE, `/api/team/members/${id.doc}`, { ...one, method: 'DELETE' })).status).toBe(409);
    expect(await h.prisma.membership.findUnique({ where: { id: id.doc } })).toMatchObject({ role: 'ORG_ADMIN' });
  });
});
