/**
 * Lectura de Google Calendar: lo que la clínica apunta en Google ocupa la agenda.
 *
 * La función que leía Google existía pero nadie la llamaba, así que el asistente podía dar
 * una cita encima de un evento. Ahora cada evento ocupado es un `TimeBlock`, que es lo que
 * ya respetan los horarios ofrecidos y `createBooking`.
 *
 * Datos sintéticos. Ninguna llamada a Google.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase, createTestPrismaClient, neutraliseProviderCredentials, type EphemeralDatabase,
} from './setup';
import { busyInterval, reconcileGoogleBusy, clearGoogleBusy, type GoogleEvent } from '@/lib/integrations/google-busy';
import { createBooking } from '@/lib/booking/service';

let eph: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;
let shopId: string, otherShop: string, ana: string, luis: string, ajena: string, service: string;

const TZ = 'America/Santo_Domingo'; // UTC-4
const NOW = new Date('2027-01-04T12:00:00Z'); // lunes 08:00 local
const ev = (over: Partial<GoogleEvent> = {}): GoogleEvent => ({
  id: 'e1', status: 'confirmed', summary: 'Cumple de María',
  start: { dateTime: '2027-01-05T10:00:00-04:00' }, end: { dateTime: '2027-01-05T11:00:00-04:00' }, ...over,
});
const shopRow = (professionalId: string | null = null) => ({ id: shopId, timezone: TZ, googleCalendarProfessionalId: professionalId });
const blocks = () => prisma.timeBlock.findMany({ where: { source: 'google' }, orderBy: { startTime: 'asc' } });

beforeAll(async () => {
  neutraliseProviderCredentials();
  eph = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: eph.url, DIRECT_URL: eph.url }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(eph.url));
  shopId = (await prisma.shop.create({ data: { name: 'A', timezone: TZ } })).id;
  otherShop = (await prisma.shop.create({ data: { name: 'B', timezone: TZ } })).id;
  ana = (await prisma.professional.create({ data: { name: 'Ana', shopId } })).id;
  luis = (await prisma.professional.create({ data: { name: 'Luis', shopId } })).id;
  ajena = (await prisma.professional.create({ data: { name: 'Ajena', shopId: otherShop } })).id;
  service = (await prisma.service.create({ data: { name: 'Limpieza', duration: 30, priceMinor: 1000, serviceType: 'CLEANING', shopId } })).id;
  for (let d = 0; d < 7; d++) {
    await prisma.shopAvailability.create({ data: { shopId, dayOfWeek: d, startTime: '08:00', endTime: '18:00' } });
  }
});
afterAll(async () => { await disconnect?.(); eph?.drop(); });
beforeEach(async () => {
  await prisma.timeBlock.deleteMany();
  await prisma.appointment.deleteMany();
});

describe('busyInterval', () => {
  it('ignora lo que no ocupa: cancelado, «disponible» o invitación rechazada', () => {
    expect(busyInterval(ev({ status: 'cancelled' }), TZ)).toBeNull();
    expect(busyInterval(ev({ transparency: 'transparent' }), TZ)).toBeNull();
    expect(busyInterval(ev({ attendees: [{ self: true, responseStatus: 'declined' }] }), TZ)).toBeNull();
    expect(busyInterval(ev(), TZ)).not.toBeNull();
  });
  it('un día completo va de medianoche a medianoche en la hora de la clínica', () => {
    const r = busyInterval(ev({ start: { date: '2027-01-05' }, end: { date: '2027-01-07' } }), TZ)!;
    expect(r.start.toISOString()).toBe('2027-01-05T04:00:00.000Z');
    expect(r.end.toISOString()).toBe('2027-01-07T04:00:00.000Z');
  });
});

describe('reconcileGoogleBusy', () => {
  it('un evento de Google impide dar una cita encima', async () => {
    const book = () => createBooking(prisma, { shopId }, {
      professionalId: ana, serviceId: service, clientName: 'P', clientPhone: '18095550100',
      startTime: new Date('2027-01-05T10:30:00-04:00'),
    });
    await reconcileGoogleBusy(prisma, shopRow(), [ev()], NOW);
    expect(await book()).toEqual({ ok: false, code: 'SLOT_TAKEN' });
    await reconcileGoogleBusy(prisma, shopRow(), [], NOW); // lo borran en Google
    expect((await book()).ok).toBe(true);
  });

  it('no guarda el título del evento', async () => {
    await reconcileGoogleBusy(prisma, shopRow(), [ev()], NOW);
    expect(JSON.stringify(await blocks())).not.toContain('María');
  });

  it('bloquea a todo el equipo, o solo a la persona dueña del calendario', async () => {
    await reconcileGoogleBusy(prisma, shopRow(), [ev()], NOW);
    expect((await blocks()).map((b) => b.professionalId).sort()).toEqual([ana, luis].sort());
    await reconcileGoogleBusy(prisma, shopRow(ana), [ev()], NOW);
    expect((await blocks()).map((b) => b.professionalId)).toEqual([ana]);
  });

  it('si la persona asignada ya no existe, bloquea a todo el equipo', async () => {
    await reconcileGoogleBusy(prisma, shopRow(ajena), [ev()], NOW);
    expect((await blocks()).map((b) => b.professionalId).sort()).toEqual([ana, luis].sort());
  });

  it('repetirla no duplica y un evento movido mueve el bloqueo', async () => {
    await reconcileGoogleBusy(prisma, shopRow(ana), [ev()], NOW);
    await reconcileGoogleBusy(prisma, shopRow(ana), [ev()], NOW);
    const moved = ev({ start: { dateTime: '2027-01-05T15:00:00-04:00' }, end: { dateTime: '2027-01-05T16:00:00-04:00' } });
    await reconcileGoogleBusy(prisma, shopRow(ana), [moved], NOW);
    const b = await blocks();
    expect(b).toHaveLength(1);
    expect(b[0].startTime.toISOString()).toBe('2027-01-05T19:00:00.000Z');
  });

  it('no toca los bloqueos puestos a mano ni los de otra clínica', async () => {
    const base = { name: 'x', type: 'BLOCK', startTime: new Date('2027-01-06T14:00:00Z'), endTime: new Date('2027-01-06T15:00:00Z') };
    await prisma.timeBlock.create({ data: { ...base, professionalId: ana } });
    await prisma.timeBlock.create({ data: { ...base, professionalId: ajena, source: 'google', externalId: 'gcal:z' } });
    await reconcileGoogleBusy(prisma, shopRow(), [], NOW);
    await clearGoogleBusy(prisma, shopId);
    expect(await prisma.timeBlock.count()).toBe(2);
  });

  describe('eventos que creó IAEVA', () => {
    const appt = (status: 'SCHEDULED' | 'CANCELLED') => prisma.appointment.create({
      data: {
        shopId, professionalId: ana, serviceId: service, clientName: 'P', clientWhatsApp: '18095550100', status,
        startTime: new Date('2027-01-05T14:00:00Z'), endTime: new Date('2027-01-05T15:00:00Z'), googleCalendarEventId: 'e1',
      },
    });
    it('su propia cita no se bloquea dos veces', async () => {
      await appt('SCHEDULED');
      await reconcileGoogleBusy(prisma, shopRow(), [ev()], NOW);
      expect(await blocks()).toHaveLength(0);
    });
    it('una cita cancelada no sigue ocupando, y se pide borrar su evento', async () => {
      const a = await appt('CANCELLED');
      const r = await reconcileGoogleBusy(prisma, shopRow(), [ev()], NOW);
      expect(await blocks()).toHaveLength(0);
      expect(r.cancelledAppointmentIds).toEqual([a.id]);
    });
    it('si la movieron en Google, el horario nuevo también queda ocupado', async () => {
      await appt('SCHEDULED');
      await reconcileGoogleBusy(prisma, shopRow(ana), [
        ev({ start: { dateTime: '2027-01-05T16:00:00-04:00' }, end: { dateTime: '2027-01-05T17:00:00-04:00' } }),
      ], NOW);
      expect(await blocks()).toHaveLength(1);
    });
  });
});
