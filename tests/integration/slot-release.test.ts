/**
 * T39 — Ofrecer un hueco liberado.
 *
 * La pieza que convierte una cancelación en una cita recuperada. Lo que se prueba aquí es
 * que la oferta llega **a quien la pidió y a una hora que aceptó** — no a cualquiera de la
 * lista.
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
import { offerReleasedSlot } from '@/lib/waitlist/slot-release';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let servicio: string;
let otroServicio: string;
let profesional: string;
let sede: string;

/** Viernes 2026-10-09, 10:00 en Santo Domingo (UTC-4) = 14:00 UTC. */
const HUECO = new Date('2026-10-09T14:00:00Z');
const AHORA = new Date('2026-10-08T14:00:00Z'); // 24 h antes

const TZ = 'America/Santo_Domingo';

/** Franja que cubre el hueco: viernes por la mañana. */
const VIERNES_MANANA = JSON.stringify([
  { dayOfWeek: 5, start: '08:00', end: '12:00' },
]);

/** Franja que NO lo cubre: viernes por la tarde. */
const VIERNES_TARDE = JSON.stringify([
  { dayOfWeek: 5, start: '14:00', end: '18:00' },
]);

const slot = () => ({
  professionalId: profesional,
  serviceId: servicio,
  locationId: sede,
  startTime: HUECO,
  endTime: new Date(HUECO.getTime() + 45 * 60_000),
});

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({
    data: { name: 'Clínica A', country: 'DO', timezone: TZ },
  })).id;
  shopB = (await prisma.shop.create({
    data: { name: 'Clínica B', country: 'DO', timezone: TZ },
  })).id;

  sede = (await prisma.location.create({
    data: { shopId: shopA, name: 'Naco', timezone: TZ },
  })).id;

  profesional = (await prisma.professional.create({
    data: { shopId: shopA, name: 'Dra. Peña', locationId: sede },
  })).id;

  servicio = (await prisma.service.create({
    data: {
      shopId: shopA, name: 'Limpieza', priceMinor: 250_000,
      duration: 45, serviceType: 'CLEANING',
    },
  })).id;

  otroServicio = (await prisma.service.create({
    data: {
      shopId: shopA, name: 'Endodoncia', priceMinor: 1_200_000,
      duration: 90, serviceType: 'TREATMENT',
    },
  })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.slotOffer.deleteMany({});
  await prisma.waitlistEntry.deleteMany({});
  await prisma.appointment.deleteMany({});
  await prisma.client.deleteMany({});
});

/** Crea un paciente en espera. Devuelve `{ clientId, entryId }`. */
async function enEspera(
  nombre: string,
  over: {
    shopId?: string;
    serviceId?: string;
    professionalId?: string | null;
    windowsJson?: string;
    minNoticeHours?: number;
    requestedAt?: Date;
    status?: string;
  } = {},
) {
  const shopId = over.shopId ?? shopA;
  const c = await prisma.client.create({
    data: { shopId, name: nombre, phoneNumber: `1809555${Math.random().toString().slice(2, 6)}` },
  });

  const e = await prisma.waitlistEntry.create({
    data: {
      shopId,
      clientId: c.id,
      serviceId: over.serviceId ?? servicio,
      professionalId: over.professionalId === undefined ? null : over.professionalId,
      minNoticeHours: over.minNoticeHours ?? 2,
      windowsJson: over.windowsJson ?? VIERNES_MANANA,
      status: over.status ?? 'active',
      requestedAt: over.requestedAt ?? new Date('2026-10-01T10:00:00Z'),
    },
  });

  return { clientId: c.id, entryId: e.id };
}

describe('T39 — se ofrece a quien lo pidió', () => {
  it('un hueco liberado llega a la persona en espera', async () => {
    const { clientId, entryId } = await enEspera('Ana');

    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });

    expect(r.offered).toBe(true);
    if (r.offered) {
      expect(r.clientId).toBe(clientId);
      expect(r.waitlistEntryId).toBe(entryId);
    }
  });

  it('la oferta queda registrada y caduca', async () => {
    await enEspera('Ana');
    await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });

    const o = await prisma.slotOffer.findFirstOrThrow({ where: { shopId: shopA } });
    expect(o.status).toBe('offered');
    // Sin caducidad, una oferta sin respuesta bloquearía el hueco para siempre.
    expect(o.expiresAt.getTime()).toBeGreaterThan(AHORA.getTime());
  });

  it('sin nadie en espera no se ofrece nada', async () => {
    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });

    expect(r.offered).toBe(false);
    if (!r.offered) expect(r.reason).toBe('no_candidates');
  });
});

describe('T39 — se ofrece a UNA persona, no a todas', () => {
  it('cinco en espera producen una sola oferta', async () => {
    // Ofrecer el mismo hueco a cinco produce cuatro decepciones y una carrera.
    for (let i = 0; i < 5; i++) await enEspera(`Paciente ${i}`);

    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });

    expect(r.offered).toBe(true);
    expect(await prisma.slotOffer.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('gana quien lleva más tiempo esperando', async () => {
    const tarde = await enEspera('Llegó después', {
      requestedAt: new Date('2026-10-05T10:00:00Z'),
    });
    const temprano = await enEspera('Llegó antes', {
      requestedAt: new Date('2026-10-01T10:00:00Z'),
    });

    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });

    expect(r.offered).toBe(true);
    if (r.offered) {
      expect(r.clientId).toBe(temprano.clientId);
      expect(r.clientId).not.toBe(tarde.clientId);
    }
  });
});

describe('T39 — se respetan las franjas que la persona declaró', () => {
  it('no se ofrece fuera de su franja', async () => {
    // El hueco es viernes a las 10:00 locales; esta persona solo acepta por la tarde.
    await enEspera('Solo tardes', { windowsJson: VIERNES_TARDE });

    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });

    expect(r.offered).toBe(false);
    if (!r.offered) expect(r.reason).toBe('no_candidates');
  });

  it('la franja se evalúa en la zona de la clínica, no en UTC', async () => {
    // El hueco son las 14:00 UTC pero las 10:00 en Santo Domingo. Evaluando en UTC
    // caería fuera de la franja de mañana y la oferta no saldría — o peor, saldría a
    // alguien que pidió tardes.
    await enEspera('Mañanas', { windowsJson: VIERNES_MANANA });

    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), {
      now: AHORA, timezone: TZ,
    });
    expect(r.offered).toBe(true);
  });

  it('sin franjas declaradas vale cualquier hora', async () => {
    await enEspera('Cualquier hora', { windowsJson: '[]' });

    expect((await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA })).offered)
      .toBe(true);
  });

  it('un JSON de franjas ilegible excluye, no amplía', async () => {
    // Una lista vacía significa «cualquier hora». Si un dato corrupto se leyera como
    // vacío, **ampliaría** las franjas de la persona y acabaría recibiendo un aviso a
    // una hora que nunca aceptó.
    await enEspera('Dato roto', { windowsJson: '{{{ no es json' });

    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });
    expect(r.offered).toBe(false);
  });
});

describe('T39 — antelación mínima', () => {
  it('no se ofrece con menos antelación de la pedida', async () => {
    await enEspera('Necesita 48 h', { minNoticeHours: 48 });

    // Quedan 24 h para el hueco.
    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });
    expect(r.offered).toBe(false);
  });

  it('con antelación suficiente sí', async () => {
    await enEspera('Le vale con 2 h', { minNoticeHours: 2 });

    expect((await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA })).offered)
      .toBe(true);
  });
});

describe('T39 — se respeta el profesional pedido', () => {
  it('quien pidió otro profesional no recibe la oferta', async () => {
    const otro = await prisma.professional.create({
      data: { shopId: shopA, name: 'Dr. Castillo' },
    });
    await enEspera('Quiere a Castillo', { professionalId: otro.id });

    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });
    expect(r.offered).toBe(false);
  });

  it('quien no pidió profesional acepta cualquiera', async () => {
    await enEspera('Le da igual', { professionalId: null });

    expect((await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA })).offered)
      .toBe(true);
  });
});

describe('T39 — no se ofrece lo que no corresponde', () => {
  it('quien espera otro servicio no recibe la oferta', async () => {
    await enEspera('Espera endodoncia', { serviceId: otroServicio });

    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });
    expect(r.offered).toBe(false);
  });

  it('una entrada ya cumplida no recibe ofertas', async () => {
    await enEspera('Ya tiene cita', { status: 'fulfilled' });

    expect((await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA })).offered)
      .toBe(false);
  });

  it('un hueco en el pasado no se ofrece', async () => {
    // Pasa al cancelar una cita que ya ocurrió.
    await enEspera('Ana');

    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), {
      now: new Date(HUECO.getTime() + 60 * 60_000),
    });

    expect(r.offered).toBe(false);
    if (!r.offered) expect(r.reason).toBe('slot_occupied');
  });

  it('un hueco que ya tiene cita no se ofrece', async () => {
    await enEspera('Ana');
    const c = await prisma.client.create({
      data: { shopId: shopA, name: 'Ocupa', phoneNumber: '18095550000' },
    });

    await prisma.appointment.create({
      data: {
        shopId: shopA, clientId: c.id, clientName: 'Ocupa',
        clientWhatsApp: '18095550000',
        professionalId: profesional, serviceId: servicio,
        startTime: HUECO, endTime: new Date(HUECO.getTime() + 45 * 60_000),
        status: 'CONFIRMED',
      },
    });

    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });
    expect(r.offered).toBe(false);
    if (!r.offered) expect(r.reason).toBe('slot_occupied');
  });
});

describe('T39 — aislamiento entre clínicas', () => {
  it('no se ofrece a alguien de otra clínica', async () => {
    await enEspera('De la clínica B', { shopId: shopB });

    const r = await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });
    expect(r.offered).toBe(false);
  });

  it('la oferta se crea en la clínica correcta', async () => {
    await enEspera('Ana');
    await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });

    expect(await prisma.slotOffer.count({ where: { shopId: shopB } })).toBe(0);
    expect(await prisma.slotOffer.count({ where: { shopId: shopA } })).toBe(1);
  });
});

describe('T39 — idempotencia', () => {
  it('ofrecer dos veces el mismo hueco no duplica', async () => {
    await enEspera('Ana');

    await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });
    await offerReleasedSlot(prisma, { shopId: shopA }, slot(), { now: AHORA });

    // El índice parcial impide dos ofertas abiertas del mismo hueco.
    expect(await prisma.slotOffer.count({
      where: { shopId: shopA, status: 'offered' },
    })).toBe(1);
  });
});
