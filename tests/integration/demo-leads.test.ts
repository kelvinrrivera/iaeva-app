/** Leads de la demo contra PostgreSQL real: alta al reservar, sin duplicados, y su seguimiento. */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import { createEphemeralDatabase, createTestPrismaClient, neutraliseProviderCredentials, type EphemeralDatabase } from './setup';

const h = vi.hoisted(() => ({ db: null as any }));
vi.mock('@/lib/database', () => ({ get db() { return h.db; } }));

import { createBooking } from '@/lib/booking/service';
import { bookPublicAppointment, parseBookRequest } from '@/lib/public-booking/book';
import { loadPublicShop } from '@/lib/public-booking/shop';
import { runLeadAction } from '@/lib/leads/admin';
import { getOptimizedSlots } from '@/lib/whatsapp/slot-optimizer';
import { buildTools } from '@/lib/whatsapp/agent/tools';

let eph: EphemeralDatabase; let prisma: PrismaClient; let disconnect: () => Promise<void>;
let shopId: string; let pro: string; let srv: string; let other: { shopId: string; pro: string; srv: string };
const PHONE = '18095550100';
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const at = (d: string, hour: number) => new Date(`${d}T${String(hour).padStart(2, '0')}:00:00Z`);

async function shop(name: string, bookingSlug: string) {
  const s = await prisma.shop.create({ data: { name, country: 'ES', timezone: 'UTC', currency: 'EUR', subscriptionStatus: 'ACTIVE', bookingSlug, bookingPageEnabled: true } as any });
  const p = await prisma.professional.create({ data: { shopId: s.id, name: 'Kelvin' } });
  const v = await prisma.service.create({ data: { shopId: s.id, name: 'Demo de IAEVA', duration: 60, bufferTime: 0, priceMinor: 0, serviceType: 'CONSULTATION' } });
  for (let d = 0; d < 7; d++) await prisma.shopAvailability.create({ data: { shopId: s.id, dayOfWeek: d, startTime: '13:00', endTime: '16:00' } });
  return { shopId: s.id, pro: p.id, srv: v.id };
}

beforeAll(async () => {
  neutraliseProviderCredentials();
  eph = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: eph.url, DIRECT_URL: eph.url }, stdio: ['ignore', 'pipe', 'pipe'] });
  ({ prisma, disconnect } = createTestPrismaClient(eph.url));
  h.db = prisma;
  ({ shopId, pro, srv } = await shop('IAEVA', 'demo-iaeva'));
  other = await shop('Clínica Sol', 'clinica-sol');
});
afterAll(async () => { await disconnect?.(); eph?.drop(); });
beforeEach(async () => { await prisma.demoLead.deleteMany(); await prisma.appointment.deleteMany(); await prisma.client.deleteMany(); });

const body = (over = {}) => ({
  serviceId: srv, date: day(3), time: '14:00', name: 'Laura Peña', phone: '+1 809 555 0100', notes: 'Quiero ver los recordatorios',
  clinicName: 'Clínica Sol', clinicLocations: 3, clinicWebsite: 'clinicasol.com', clinicSystem: 'Dentalink', ...over,
});
async function bookWeb(over = {}) {
  const req = parseBookRequest(body(over), { demo: true });
  if ('ok' in req) throw new Error(req.message);
  return bookPublicAppointment(prisma, (await loadPublicShop(prisma, 'demo-iaeva'))!, req);
}
const lead = () => prisma.demoLead.findUnique({ where: { phone: PHONE }, include: { events: { orderBy: { createdAt: 'asc' } } } });
const direct = (s: { shopId: string; pro: string; srv: string }, d: string, hour: number, source = 'whatsapp') =>
  createBooking(prisma, { shopId: s.shopId }, { professionalId: s.pro, serviceId: s.srv, clientName: 'Laura', clientPhone: PHONE, startTime: at(d, hour), source });

describe('alta del lead', () => {
  it('la reserva web guarda la clínica, el país del prefijo y la cita, una sola vez', async () => {
    const r = await bookWeb();
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const l = (await lead())!;
    expect(l).toMatchObject({
      contactName: 'Laura Peña', clinicName: 'Clínica Sol', locations: 3, website: 'https://clinicasol.com', currentSystem: 'Dentalink',
      country: 'DO', message: 'Quiero ver los recordatorios', source: 'web', stage: 'BOOKED', appointmentId: (r as any).appointmentId,
    });
    expect(l.events.map((e) => e.type)).toEqual(['BOOKED']);
    const appt = await prisma.appointment.findFirstOrThrow();
    expect(appt.notes).toContain('Clínica: Clínica Sol (República Dominicana). Sucursales: 3.');
  });

  it('por otra vía también entra, y volver a reservar no duplica ni borra lo que ya se sabía', async () => {
    expect((await direct({ shopId, pro, srv }, day(3), 13)).ok).toBe(true);
    expect(await lead()).toMatchObject({ stage: 'BOOKED', source: 'whatsapp', country: 'DO', clinicName: null });
    await bookWeb({ time: '15:00' });
    await direct({ shopId, pro, srv }, day(4), 13);
    expect(await prisma.demoLead.count()).toBe(1);
    const l = (await lead())!;
    expect(l).toMatchObject({ clinicName: 'Clínica Sol', source: 'whatsapp' });
    expect(l.events).toHaveLength(3);
  });

  it('las citas de una clínica cliente nunca crean un lead', async () => {
    expect((await direct(other, day(3), 13)).ok).toBe(true);
    expect(await prisma.demoLead.count()).toBe(0);
  });

  it('quien ya es cliente no vuelve atrás al reservar', async () => {
    await bookWeb();
    await prisma.demoLead.updateMany({ data: { stage: 'WON' } });
    await bookWeb({ date: day(4) });
    expect((await lead())!.stage).toBe('WON');
  });
});

describe('tramos de una hora', () => {
  it('la web y el asistente ofrecen solo horas en punto; una clínica sigue con 15 minutos', async () => {
    expect((await getOptimizedSlots(shopId, pro, day(3), srv)).sort()).toEqual(['13:00', '14:00', '15:00']);
    expect(await getOptimizedSlots(other.shopId, other.pro, day(3), other.srv)).toContain('13:15');
    expect(await bookWeb({ time: '13:15' })).toMatchObject({ ok: false, code: 'slot_unavailable' });
  });
});

describe('asistente de WhatsApp', () => {
  const ctx = (guidedDemo: boolean) => ({
    shopId, phoneNumber: PHONE, clientId: null, shopTimezone: 'UTC', shopCountry: 'ES', shopCurrency: 'EUR',
    scratch: { serviceId: srv, serviceConfirmedByClient: true }, pendingInteractive: null, guidedDemo,
  }) as any;

  it('no reserva la demo hasta tener los datos de la clínica', async () => {
    const tools = buildTools(ctx(true)) as any;
    const args = { serviceId: srv, professionalId: pro, dateTime: `${day(3)}T13:00:00`, clientName: 'Laura' };
    expect(await tools.create_appointment.execute(args)).toMatchObject({ error: 'clinic_details_required', missing: ['nombre de la clínica', 'número de sedes', 'web', 'sistema de gestión'] });
    expect(await tools.save_clinic_details.execute({ clinicName: 'Clínica Sol', locations: 2 })).toMatchObject({ ok: true, missing: ['web', 'sistema de gestión'] });
    expect(await tools.save_clinic_details.execute({ website: 'no sé' })).toMatchObject({ ok: false, error: 'invalid_website' });
    expect(await tools.save_clinic_details.execute({ noWebsite: true, currentSystem: 'Excel' })).toMatchObject({ ok: true, missing: [] });
    expect((await tools.create_appointment.execute(args)).error).not.toBe('clinic_details_required');
    expect(await lead()).toMatchObject({ stage: 'CONTACT', clinicName: 'Clínica Sol', locations: 2, noWebsite: true, currentSystem: 'Excel', country: 'DO' });
  });

  it('en una clínica cliente la herramienta no existe', () => {
    expect(buildTools(ctx(false))).not.toHaveProperty('save_clinic_details');
  });
});

describe('seguimiento desde /admin', () => {
  it('etapa, próximo paso y notas quedan en el historial', async () => {
    await bookWeb();
    const { id } = (await lead())!;
    await runLeadAction(prisma, { action: 'setStage', id, stage: 'DONE' });
    expect(await runLeadAction(prisma, { action: 'setNextStep', id, nextStep: 'Llamar', date: null })).toMatchObject({ ok: false, status: 400 });
    await runLeadAction(prisma, { action: 'setNextStep', id, nextStep: 'Llamar', date: '2027-01-20' });
    await runLeadAction(prisma, { action: 'addNote', id, body: 'Le gustó el llenado de horarios' });
    let l = (await lead())!;
    expect(l.nextStepAt!.toISOString().slice(0, 10)).toBe('2027-01-20');
    expect(l.events.map((e) => e.body).slice(1)).toEqual(['Demo hecha', 'Próximo paso para el 20 de enero de 2027: Llamar', 'Le gustó el llenado de horarios']);
    await runLeadAction(prisma, { action: 'setStage', id, stage: 'LOST', lostReason: 'Precio' });
    l = (await lead())!;
    expect(l).toMatchObject({ stage: 'LOST', lostReason: 'Precio', nextStep: null, nextStepAt: null });
  });

  it('borrar el lead borra su historial y deja la cita', async () => {
    await bookWeb();
    const { id } = (await lead())!;
    expect(await runLeadAction(prisma, { action: 'delete', id })).toEqual({ ok: true });
    expect(await prisma.demoLeadEvent.count()).toBe(0);
    expect(await prisma.appointment.count()).toBe(1);
    expect(await runLeadAction(prisma, { action: 'addNote', id, body: 'x' })).toMatchObject({ status: 404 });
  });
});
