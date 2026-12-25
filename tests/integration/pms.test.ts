/**
 * Dentalink y Medilink: la agenda del programa de la clínica y la de IAEVA son la misma.
 *
 * El programa es simulado (`fake-pms.ts`), con las rutas y los campos de su documentación.
 * No prueba que la documentación diga la verdad: eso solo lo hará una cuenta real.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import { createEphemeralDatabase, createTestPrismaClient, neutraliseProviderCredentials, type EphemeralDatabase } from './setup';
import { FakePms } from './fake-pms';
import { createBooking } from '@/lib/booking/service';
import { pmsSlotFree, pushAppointmentChange } from '@/lib/pms/push';
import { syncPms } from '@/lib/pms/sync';
import { activatePms, connectPms, pmsOverview, resolveConflict } from '@/lib/pms/settings';
import { disconnectPms } from '@/lib/pms/connection';
import { loadRangeAvailability } from '@/lib/public-booking/availability';
import { eraseSubjectData } from '@/lib/privacy/subject-rights';
import { cancelPatientAppointment } from '@/lib/whatsapp/agent/proposed-actions';

let eph: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;
let shopId: string, other: string, ana: string, luis: string, libre: string, service: string;
let pms: FakePms;

const TZ = 'America/Santiago'; // UTC-3 en enero
const NOW = new Date('2027-01-04T12:00:00Z'); // lunes 09:00
const at = (hhmm: string, date = '2027-01-05') => new Date(`${date}T${hhmm}:00-03:00`);

beforeAll(async () => {
  neutraliseProviderCredentials();
  eph = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: eph.url, DIRECT_URL: eph.url }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(eph.url));
  shopId = (await prisma.shop.create({ data: { name: 'A', timezone: TZ, country: 'CL' } })).id;
  other = (await prisma.shop.create({ data: { name: 'B', timezone: TZ, country: 'CL' } })).id;
  ana = (await prisma.professional.create({ data: { name: 'Ana Pérez', shopId } })).id;
  luis = (await prisma.professional.create({ data: { name: 'Luis Gil', shopId } })).id;
  libre = (await prisma.professional.create({ data: { name: 'Sin emparejar', shopId } })).id;
  service = (await prisma.service.create({ data: { name: 'Limpieza', duration: 40, priceMinor: 1000, serviceType: 'CLEANING', shopId } })).id;
  for (let d = 0; d < 7; d++) await prisma.shopAvailability.create({ data: { shopId, dayOfWeek: d, startTime: '09:00', endTime: '15:00' } });
});
afterAll(async () => { await disconnect?.(); eph?.drop(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

async function setup(provider: 'dentalink' | 'medilink') {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  await disconnectPms(prisma, shopId);
  await prisma.administrativeCase.deleteMany();
  await prisma.timeBlock.deleteMany();
  await prisma.appointment.deleteMany();
  await prisma.client.deleteMany();
  pms = new FakePms(provider);
  vi.stubGlobal('fetch', pms.fetch);
  await connectPms(prisma, shopId, { provider, token: ' Token tok-ok ' });
  await activatePms(prisma, shopId, [
    { professionalId: ana, externalId: 31, branchId: 1 }, { professionalId: luis, externalId: 32, branchId: 1 },
  ]);
  pms.calls = [];
}
const book = (time = '10:00', over: object = {}) => createBooking(prisma, { shopId }, {
  professionalId: ana, serviceId: service, clientName: 'José Vila', clientPhone: '56987654321', startTime: at(time), source: 'whatsapp', ...over,
});
const booked = async (time = '10:00', over: object = {}) => {
  const r = await book(time, over);
  if (!r.ok) throw new Error(r.code);
  return r.appointmentId;
};
const link = (appointmentId: string) => prisma.pmsAppointmentLink.findUniqueOrThrow({ where: { appointmentId } });
const appt = (id: string) => prisma.appointment.findUniqueOrThrow({ where: { id } });
const sync = (minutes = 0) => { const n = new Date(+NOW + minutes * 60_000); vi.setSystemTime(n); return syncPms(prisma, shopId, n); };
const slots = async (pro = ana, date = '2027-01-05') => (await loadRangeAvailability(prisma, {
  shopId, timeZone: TZ, serviceId: service, professionalIds: [pro], from: date, days: 1, now: NOW, minNoticeMinutes: 0, horizonDays: 60,
}))[date].map((s) => s.time);

describe.each(['dentalink', 'medilink'] as const)('%s', (provider) => {
  beforeEach(() => setup(provider));

  it('lo ocupado allí no se ofrece aquí, y solo se ofrecen horas de su agenda', async () => {
    // Su jornada acaba a las 13:00 y la de aquí a las 15:00. La cita de 40 min ocupa dos casillas de 30.
    expect(await slots()).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00']);
    pms.add({ time: '10:00', chair: 1 });
    await sync();
    expect(await slots()).toContain('10:00'); // queda el sillón 2
    pms.add({ time: '10:00', chair: 2 });
    pms.closed.add('2027-01-06');
    await sync();
    expect(await slots()).toEqual(['09:00', '10:30', '11:00', '11:30', '12:00']);
    expect(await slots(ana, '2027-01-06')).toEqual([]);
    expect(await slots(luis)).toContain('10:00');
  });

  it('los bloqueos no llevan datos de pacientes, y su agenda se pide sin detalles', async () => {
    pms.add({ time: '10:00', chair: 1 }); pms.add({ time: '10:00', chair: 2 });
    await sync();
    const blocks = await prisma.timeBlock.findMany();
    expect(new Set(blocks.map((b) => b.name))).toEqual(new Set([`Ocupado (${provider === 'dentalink' ? 'Dentalink' : 'Medilink'})`]));
    expect(JSON.stringify(blocks)).not.toContain('Privado');
  });

  it('una reserva de WhatsApp queda apuntada allí, con ficha nueva', async () => {
    const id = await booked();
    expect(pms.appts).toHaveLength(1);
    expect(pms.appts[0]).toMatchObject({ pro: 31, branch: 1, chair: 1, date: '2027-01-05', time: '10:00', minutes: 60, state: 7 });
    expect(pms.patients).toEqual([expect.objectContaining({ nombre: 'José', apellidos: 'Vila', celular: '56987654321' })]);
    expect(await link(id)).toMatchObject({ state: 'SYNCED', externalId: pms.appts[0].id, pushedStatus: 'SCHEDULED' });
    await sync();
    // Su propia cita no la bloquea dos veces.
    expect(await prisma.timeBlock.count({ where: { startTime: { lt: at('10:40') }, endTime: { gt: at('10:00') }, professionalId: ana } })).toBe(0);
  });

  it('usa la ficha que ya existía, aunque el celular esté escrito de otra forma', async () => {
    pms.patients.push({ id: 5, nombre: 'Marta', apellidos: 'Vila', celular: '+56 9 8765 4321' }, { id: 6, nombre: 'Jose', apellidos: 'Vila Ríos', celular: '9 8765 4321' });
    await booked();
    expect(pms.patients).toHaveLength(2);
    expect(pms.appts[0].patient).toBe(6);
  });

  it('si allí se ocupó hace un minuto, aquí tampoco se da', async () => {
    pms.add({ time: '10:00', chair: 1 }); pms.add({ time: '10:30', chair: 2 });
    expect(await book()).toEqual({ ok: false, code: 'SLOT_TAKEN' });
    expect(await prisma.appointment.count()).toBe(0);
    expect(pms.writes()).toEqual([]);
  });

  it('si se ocupa justo entre mirarla y apuntarla, la cita no queda aquí', async () => {
    const real = pms.fetch;
    vi.stubGlobal('fetch', async (u: any, i: any) => {
      if (i?.method === 'POST' && String(u).includes('/citas')) { pms.add({ time: '10:00', chair: 1 }); pms.add({ time: '10:00', chair: 2 }); }
      return real(u, i);
    });
    expect(await book()).toEqual({ ok: false, code: 'SLOT_TAKEN' });
    expect(await prisma.appointment.count()).toBe(0);
    expect(await prisma.pmsAppointmentLink.count()).toBe(0);
  });

  it('si no contesta, la reserva se queda y se apunta después', async () => {
    pms.fails.push({ match: /./, status: 503, times: 99 });
    const id = await booked();
    expect(await link(id)).toMatchObject({ state: 'PENDING', externalId: null, lastError: 'unavailable' });
    pms.fails = [];
    await sync(5);
    expect(await link(id)).toMatchObject({ state: 'SYNCED' });
    expect(pms.appts).toHaveLength(1);
  });

  it('si la apuntó pero la respuesta se perdió, no la apunta dos veces', async () => {
    pms.fails.push({ match: /^POST v\d\/citas$/, afterWrite: true, times: 1 });
    const id = await booked();
    expect((await link(id)).state).toBe('PENDING');
    await sync(5);
    expect(pms.appts).toHaveLength(1);
    expect(await link(id)).toMatchObject({ state: 'SYNCED', externalId: pms.appts[0].id });
  });

  it('si la rechaza con la hora libre, la cita se queda y se avisa al equipo', async () => {
    pms.fails.push({ match: /^POST v\d\/citas$/, status: 422, times: 1 });
    const id = await booked();
    expect(await link(id)).toMatchObject({ state: 'CONFLICT', lastError: 'refused' });
    expect(await prisma.administrativeCase.count({ where: { shopId, reasonCode: 'pms_conflict', appointmentId: id } })).toBe(1);
    const o = await pmsOverview(prisma, shopId);
    expect(o.conflicts).toEqual([expect.objectContaining({ clientName: 'José Vila', reason: 'refused' })]);
    expect(await resolveConflict(prisma, shopId, o.conflicts[0].id, 'retry')).toEqual({ resolved: true });
    expect(pms.live()).toHaveLength(1);
  });

  it('cancelar por WhatsApp la anula allí', async () => {
    const id = await booked();
    await cancelPatientAppointment(prisma, { shopId, phone: '56987654321' }, id);
    expect(pms.appts[0].state).toBe(1);
    expect(await link(id)).toMatchObject({ pushedStatus: 'CANCELLED', state: 'SYNCED' });
  });

  it('borrarla en el panel también la anula, y confirmarla la confirma', async () => {
    const id = await booked();
    await prisma.appointment.update({ where: { id }, data: { status: 'CONFIRMED' } });
    await pushAppointmentChange(prisma, id);
    expect(pms.appts[0].state).toBe(12);
    await prisma.appointment.delete({ where: { id } });
    await pushAppointmentChange(prisma, id);
    expect(pms.appts[0].state).toBe(1);
  });

  it('moverla aquí la mueve allí, y nunca queda duplicada', async () => {
    const id = await booked();
    await prisma.appointment.update({ where: { id }, data: { startTime: at('12:00'), endTime: at('12:40') } });
    await pushAppointmentChange(prisma, id);
    expect(pms.live()).toEqual([expect.objectContaining({ time: '12:00', minutes: 60 })]);
    expect(await link(id)).toMatchObject({ state: 'SYNCED', staleExternalId: null, externalId: pms.live()[0].id });
    pms.calls = [];
    await pushAppointmentChange(prisma, id);
    expect(pms.calls).toEqual([]);
  });

  it('un cambio cuya respuesta se perdió se completa sin duplicar ni dar falso aviso', async () => {
    const id = await booked();
    await prisma.appointment.update({ where: { id }, data: { startTime: at('12:00'), endTime: at('12:40') } });
    pms.fails.push({ match: /^POST v\d\/citas/, afterWrite: true, times: 1 });
    await pushAppointmentChange(prisma, id);
    expect((await link(id)).state).toBe('PENDING');
    await sync(5);
    expect(pms.live()).toEqual([expect.objectContaining({ time: '12:00' })]);
    expect((await link(id)).state).toBe('SYNCED');
  });

  it('un cambio que llegó por una vía sin aviso lo recoge la siguiente vuelta', async () => {
    const id = await booked();
    await prisma.appointment.update({ where: { id }, data: { status: 'CANCELLED' } });
    await sync(5);
    expect(pms.live()).toEqual([]);
  });

  it('mover a una hora que allí se ocupó: se avisa, sin tocar nada', async () => {
    const id = await booked();
    pms.add({ time: '12:00', chair: 1 }); pms.add({ time: '12:00', chair: 2 });
    expect(await pmsSlotFree(prisma, { shopId, professionalId: ana, startsAt: at('12:00'), minutes: 40, ignoreAppointmentId: id })).toBe(false);
    await prisma.appointment.update({ where: { id }, data: { startTime: at('12:00'), endTime: at('12:40') } });
    await pushAppointmentChange(prisma, id);
    expect(await link(id)).toMatchObject({ state: 'CONFLICT', lastError: 'taken' });
    expect(pms.live().filter((a) => a.time === '10:00')).toHaveLength(1);
  });

  it('anulada, movida o confirmada allí, aquí queda igual', async () => {
    const [a, b, c] = [await booked('09:00'), await booked('10:00', { clientPhone: '56911112222' }), await booked('12:00', { clientPhone: '56933334444' })];
    await prisma.appointment.update({ where: { id: b }, data: { reminder24hSentAt: NOW } });
    pms.appts[0].state = 20;
    Object.assign(pms.appts[1], { time: '11:00', date: '2027-01-07', pro: 32 });
    pms.appts[2].state = 3;
    await sync(5);
    expect((await appt(a)).status).toBe('CANCELLED');
    expect(await appt(b)).toMatchObject({ startTime: at('11:00', '2027-01-07'), endTime: at('11:40', '2027-01-07'), professionalId: luis, reminder24hSentAt: null });
    expect((await appt(c)).status).toBe('CONFIRMED');
    pms.calls = [];
    await sync(10);
    expect(pms.writes()).toEqual([]);
  });

  it('borrada allí: no se cancela sola, se avisa', async () => {
    const id = await booked();
    pms.appts = [];
    await sync(5);
    expect((await appt(id)).status).toBe('SCHEDULED');
    expect(await link(id)).toMatchObject({ state: 'CONFLICT', lastError: 'missing' });
  });

  it('con el token caducado conserva los bloqueos y avisa una sola vez', async () => {
    pms.closed.add('2027-01-06');
    await sync();
    const before = await prisma.timeBlock.count();
    pms.token = 'otro';
    expect(await sync(5)).toEqual({ ok: false, error: 'auth' });
    await sync(10);
    expect(await prisma.timeBlock.count()).toBe(before);
    expect(await prisma.administrativeCase.count({ where: { shopId, reasonCode: 'pms_auth' } })).toBe(1);
    const id = await booked();
    // Token nuevo: lo pendiente sale en la siguiente vuelta.
    await connectPms(prisma, shopId, { provider, token: 'otro' });
    expect(await sync(15)).toEqual({ ok: true });
    expect((await link(id)).state).toBe('SYNCED');
  });

  it('no toca a quien no está emparejado, ni lo importado, ni lo que trae su propio id', async () => {
    await booked('10:00', { professionalId: libre });
    await booked('10:00', { source: 'import' });
    await booked('11:00', { source: 'api', externalId: 'x-1' });
    expect(pms.calls).toEqual([]);
  });

  it('dos personas a la vez por el último sillón: solo una', async () => {
    pms.chairs = [1];
    const r = await Promise.all([book('10:00'), book('10:30', { clientPhone: '56911112222' })]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(pms.live()).toHaveLength(1);
  });

  it('desconectar quita los bloqueos y el token, no las citas', async () => {
    await booked();
    await disconnectPms(prisma, shopId);
    expect(await prisma.timeBlock.count()).toBe(0);
    expect(await prisma.pmsConnection.count()).toBe(0);
    expect(await prisma.appointment.count()).toBe(1);
    expect(pms.live()).toHaveLength(1);
  });
});

describe('conexión', () => {
  beforeEach(() => setup('dentalink'));

  it('el token se guarda cifrado y no sale en la respuesta', async () => {
    expect((await prisma.pmsConnection.findUniqueOrThrow({ where: { shopId } })).token).toMatch(/^encv1\./);
    expect(JSON.stringify(await pmsOverview(prisma, shopId))).not.toMatch(/tok-ok|encv1/);
  });
  it('rechaza un token que no funciona sin perder el que había', async () => {
    const before = await prisma.pmsConnection.findUniqueOrThrow({ where: { shopId } });
    await expect(connectPms(prisma, shopId, { provider: 'dentalink', token: 'malo' })).rejects.toMatchObject({ code: 'pms_auth' });
    expect((await prisma.pmsConnection.findUniqueOrThrow({ where: { shopId } })).token).toBe(before.token);
  });
  it('no empareja profesionales de otra clínica, inventados o repetidos', async () => {
    const ajena = (await prisma.professional.create({ data: { name: 'Ajena', shopId: other } })).id;
    const l = (professionalId: string, externalId = 31, branchId = 1) => ({ professionalId, externalId, branchId });
    for (const bad of [[], [l(ajena)], [l(ana, 33)], [l(ana, 31, 2)], [l(ana), l(luis)], [l(ana), l(ana, 32)]]) {
      await expect(activatePms(prisma, shopId, bad)).rejects.toMatchObject({ status: 422 });
    }
  });
  it('borrar a un paciente olvida cuál es su ficha allí y no envía lo que faltaba', async () => {
    const sent = await booked('10:00');
    pms.fails.push({ match: /./, status: 503, times: 99 });
    const waiting = await booked('12:00');
    const client = await prisma.client.findFirstOrThrow({ where: { shopId } });
    await eraseSubjectData(prisma, { shopId, actorId: 'x' } as never, client.id);
    expect((await link(sent)).patientExternalId).toBeNull();
    expect(await prisma.pmsAppointmentLink.count({ where: { appointmentId: waiting } })).toBe(0);
  });
  it('una clínica no ve ni resuelve los conflictos de otra', async () => {
    pms.fails.push({ match: /^POST v\d\/citas$/, status: 422, times: 1 });
    const id = (await link(await booked())).id;
    await expect(resolveConflict(prisma, other, id, 'dismiss')).rejects.toMatchObject({ status: 404 });
    expect((await pmsOverview(prisma, other)).conflicts).toEqual([]);
  });
});
