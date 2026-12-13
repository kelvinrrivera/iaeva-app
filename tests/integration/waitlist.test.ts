/**
 * T39 — Lista de espera y ofertas de huecos.
 *
 * El requisito concreto del plan: «Probar **veinte aceptaciones simultáneas**: una cita;
 * otras respuestas ofrecen alternativas **sin revelar pacientes**. Probar cita creada
 * manualmente mientras existe oferta».
 *
 * Las dos mitades importan por igual. Que solo se cree una cita es correción; que las
 * otras diecinueve respuestas no dejen deducir que otra persona reservó es privacidad, y
 * en salud el calendario de ocupación revela quién acude a una clínica y cuándo.
 *
 * Datos sintéticos. Ningún envío.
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
  createOffer,
  acceptOffer,
  cancelOffersForSlot,
  expireStaleOffers,
  offerAuthorises,
  DEFAULT_OFFER_TTL_MINUTES,
} from '@/lib/waitlist/offers';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let proA: string;
let srvA: string;
const clientes: string[] = [];

const AHORA = new Date('2026-09-22T12:00:00Z');
const minutos = (n: number) => n * 60_000;
const HUECO = new Date('2026-09-25T10:00:00Z');
const HUECO_FIN = new Date('2026-09-25T10:30:00Z');

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({ data: { timezone: 'UTC', name: 'Clínica A' } })).id;
  shopB = (await prisma.shop.create({ data: { timezone: 'UTC', name: 'Clínica B' } })).id;

  proA = (await prisma.professional.create({
    data: { shopId: shopA, name: 'Profesional A' },
  })).id;

  srvA = (await prisma.service.create({
    data: {
      shopId: shopA, name: 'Consulta', duration: 30, priceMinor: 5000,
      serviceType: 'CONSULTATION',
    },
  })).id;

  // Disponibilidad de 08:00 a 20:00 el día del hueco. `createBooking` calcula el día con
  // `getDay()` sobre la fecha local del proceso, así que se deriva de HUECO en vez de
  // escribir un número a mano: un literal equivocado haría fallar la reserva por un
  // motivo que nada tiene que ver con lo que se está probando.
  await prisma.shopAvailability.create({
    data: {
      shopId: shopA, dayOfWeek: HUECO.getDay(),
      startTime: '08:00', endTime: '20:00',
    },
  });

  for (let i = 0; i < 20; i++) {
    const c = await prisma.client.create({
      data: {
        shopId: shopA, name: `Paciente ${i}`,
        phoneNumber: `+1809555${String(1000 + i)}`,
      },
    });
    clientes.push(c.id);
  }
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.slotOffer.deleteMany({});
  await prisma.waitlistEntry.deleteMany({});
  await prisma.appointment.deleteMany({});
});

/** Crea una entrada en la lista para el cliente indicado. */
async function entrada(clientId: string, requestedAt = AHORA) {
  return prisma.waitlistEntry.create({
    data: {
      shopId: shopA, clientId, serviceId: srvA,
      professionalId: proA, minNoticeHours: 2,
      status: 'active', requestedAt,
    },
  });
}

/** Oferta lista para aceptar. */
async function ofertaPara(clientId: string, startTime = HUECO) {
  const e = await entrada(clientId);
  const r = await createOffer(prisma, { shopId: shopA }, {
    waitlistEntryId: e.id,
    clientId,
    professionalId: proA,
    serviceId: srvA,
    startTime,
    endTime: new Date(startTime.getTime() + minutos(30)),
    now: AHORA,
  });
  if (!r.ok) throw new Error(`no se pudo crear la oferta: ${r.code}`);
  return { offerId: r.offerId, entryId: e.id, expiresAt: r.expiresAt };
}

describe('T39 — una oferta activa por hueco', () => {
  it('crea una oferta con caducidad de 15 minutos', async () => {
    const { expiresAt } = await ofertaPara(clientes[0]);
    expect(expiresAt.getTime()).toBe(AHORA.getTime() + minutos(DEFAULT_OFFER_TTL_MINUTES));
  });

  it('un segundo intento sobre el mismo hueco no pisa la oferta viva', async () => {
    await ofertaPara(clientes[0]);
    const e2 = await entrada(clientes[1]);

    const r = await createOffer(prisma, { shopId: shopA }, {
      waitlistEntryId: e2.id, clientId: clientes[1],
      professionalId: proA, serviceId: srvA,
      startTime: HUECO, endTime: HUECO_FIN, now: AHORA,
    });

    expect(r).toEqual({ ok: false, code: 'SLOT_ALREADY_OFFERED' });
    expect(await prisma.slotOffer.count({ where: { shopId: shopA, status: 'offered' } }))
      .toBe(1);
  });

  it('la base impone la unicidad, no solo el código', async () => {
    const { entryId } = await ofertaPara(clientes[0]);
    await expect(
      prisma.slotOffer.create({
        data: {
          shopId: shopA, waitlistEntryId: entryId, clientId: clientes[1],
          professionalId: proA, serviceId: srvA,
          startTime: HUECO, endTime: HUECO_FIN,
          status: 'offered', expiresAt: new Date(AHORA.getTime() + minutos(15)),
          idempotencyKey: 'otra-clave',
        },
      }),
    ).rejects.toThrow();
  });

  it('tras caducar, el hueco se puede ofrecer a otra persona', async () => {
    // El índice es parcial a propósito: las ofertas muertas no bloquean el hueco.
    await ofertaPara(clientes[0]);
    await expireStaleOffers(prisma, { shopId: shopA }, new Date(AHORA.getTime() + minutos(20)));

    const e2 = await entrada(clientes[1]);
    const r = await createOffer(prisma, { shopId: shopA }, {
      waitlistEntryId: e2.id, clientId: clientes[1],
      professionalId: proA, serviceId: srvA,
      startTime: HUECO, endTime: HUECO_FIN,
      now: new Date(AHORA.getTime() + minutos(20)),
    });

    expect(r.ok).toBe(true);
  });

  it('no se ofrece un hueco que ya tiene cita', async () => {
    await prisma.appointment.create({
      data: {
        shopId: shopA, professionalId: proA, serviceId: srvA,
        startTime: HUECO, endTime: HUECO_FIN, status: 'SCHEDULED',
        clientName: 'Reserva de recepción', clientWhatsApp: '+18095550000',
      },
    });

    const e = await entrada(clientes[0]);
    const r = await createOffer(prisma, { shopId: shopA }, {
      waitlistEntryId: e.id, clientId: clientes[0],
      professionalId: proA, serviceId: srvA,
      startTime: HUECO, endTime: HUECO_FIN, now: AHORA,
    });

    expect(r).toEqual({ ok: false, code: 'SLOT_TAKEN' });
  });
});

describe('T39 — veinte aceptaciones simultáneas', () => {
  it('veinte intentos sobre la oferta viva producen una sola cita', async () => {
    // El escenario real: hay UNA oferta viva del hueco —el índice parcial de la base no
    // permite otra cosa— y llegan veinte peticiones a la vez. Puede ser el mismo enlace
    // pulsado veinte veces, o veinte reintentos de red.
    const { offerId } = await ofertaPara(clientes[0]);

    const resultados = await Promise.all(
      Array.from({ length: 20 }, () =>
        acceptOffer(prisma, { shopId: shopA }, {
          offerId, clientId: clientes[0],
        }, { now: AHORA }),
      ),
    );

    // Lo que importa: una cita, no veinte.
    const citas = await prisma.appointment.findMany({ where: { shopId: shopA } });
    expect(citas).toHaveLength(1);

    // Y al menos una petición recibió confirmación: no se pierde la reserva por la carrera.
    expect(resultados.filter((r) => r.ok).length).toBeGreaterThanOrEqual(1);
  });

  it('todas las respuestas apuntan a la misma cita o rechazan sin revelar nada', async () => {
    const { offerId } = await ofertaPara(clientes[0]);

    const resultados = await Promise.all(
      Array.from({ length: 20 }, () =>
        acceptOffer(prisma, { shopId: shopA }, {
          offerId, clientId: clientes[0],
        }, { now: AHORA }),
      ),
    );

    const ids = new Set(resultados.filter((r) => r.ok).map((r) => r.ok && r.appointmentId));
    // Ninguna respuesta afirmativa apunta a una cita distinta.
    expect(ids.size).toBeLessThanOrEqual(1);

    for (const r of resultados) {
      if (r.ok) continue;
      // Los rechazos de una carrera nunca explican que otra petición ganó.
      expect(['SLOT_NO_LONGER_AVAILABLE', 'OFFER_ALREADY_USED']).toContain(r.code);
    }
  });

  it('el siguiente de la lista compite por el hueco cuando el primero no responde', async () => {
    // La secuencia real: la oferta caduca, se libera el índice, y se ofrece al siguiente.
    const { offerId: primera } = await ofertaPara(clientes[0]);

    const despues = new Date(AHORA.getTime() + minutos(20));
    await expireStaleOffers(prisma, { shopId: shopA }, despues);

    const e2 = await entrada(clientes[1]);
    const segunda = await createOffer(prisma, { shopId: shopA }, {
      waitlistEntryId: e2.id, clientId: clientes[1],
      professionalId: proA, serviceId: srvA,
      startTime: HUECO, endTime: HUECO_FIN, now: despues,
    });
    expect(segunda.ok).toBe(true);
    if (!segunda.ok) return;

    // La primera persona intenta aceptar tarde: su oferta ya venció.
    const tardia = await acceptOffer(prisma, { shopId: shopA }, {
      offerId: primera, clientId: clientes[0],
    }, { now: despues });
    expect(tardia.ok).toBe(false);

    // La segunda sí puede.
    const r = await acceptOffer(prisma, { shopId: shopA }, {
      offerId: segunda.offerId, clientId: clientes[1],
    }, { now: despues });

    expect(r.ok).toBe(true);
    expect(await prisma.appointment.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('ninguna respuesta de rechazo revela pacientes', async () => {
    // La mitad del requisito que es privacidad y no corrección.
    const { offerId } = await ofertaPara(clientes[0]);

    // Se cubre el hueco por otra vía para forzar un rechazo con alternativas.
    await prisma.appointment.create({
      data: {
        shopId: shopA, professionalId: proA, serviceId: srvA,
        startTime: HUECO, endTime: HUECO_FIN, status: 'SCHEDULED',
        clientName: 'Reserva de recepción', clientWhatsApp: '+18095550000',
      },
    });

    const r = await acceptOffer(prisma, { shopId: shopA }, {
      offerId, clientId: clientes[0],
    }, { now: AHORA });

    expect(r.ok).toBe(false);
    if (r.ok) return;

    const serializado = JSON.stringify(r);
    // Ni ids de otros pacientes, ni nombres, ni teléfonos.
    for (const otro of clientes.slice(1)) {
      expect(serializado).not.toContain(otro);
    }
    expect(serializado).not.toMatch(/Paciente \d/);
    expect(serializado).not.toContain('Reserva de recepción');
    expect(serializado).not.toMatch(/\+1809/);
    // Tampoco el motivo real: «otra persona reservó» permite deducir actividad.
    expect(serializado.toLowerCase()).not.toContain('otra persona');
  });

  it('las alternativas son solo horas, nunca pacientes', async () => {
    const { offerId } = await ofertaPara(clientes[0]);

    // Otra oferta viva para la misma persona: alternativa legítima de mostrar.
    const e2 = await entrada(clientes[0]);
    const otroHueco = new Date('2026-09-25T11:00:00Z');
    await createOffer(prisma, { shopId: shopA }, {
      waitlistEntryId: e2.id, clientId: clientes[0],
      professionalId: proA, serviceId: srvA,
      startTime: otroHueco, endTime: new Date(otroHueco.getTime() + minutos(30)),
      now: AHORA,
    });

    await prisma.slotOffer.update({
      where: { id: offerId }, data: { status: 'cancelled' },
    });

    const r = await acceptOffer(prisma, { shopId: shopA }, {
      offerId, clientId: clientes[0],
    }, { now: AHORA });

    expect(r.ok).toBe(false);
    if (r.ok) return;

    expect(r.alternatives.length).toBeGreaterThan(0);
    for (const alt of r.alternatives) {
      // La forma del objeto es la garantía: solo tiempos y profesional.
      expect(Object.keys(alt).sort()).toEqual(['endTime', 'professionalId', 'startTime']);
    }
  });
});

describe('T39 — una oferta vencida no autoriza reserva', () => {
  it('aceptar después de la caducidad no crea cita', async () => {
    const { offerId } = await ofertaPara(clientes[0]);

    const r = await acceptOffer(prisma, { shopId: shopA }, {
      offerId, clientId: clientes[0],
    }, { now: new Date(AHORA.getTime() + minutos(16)) });

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('OFFER_EXPIRED');
    expect(await prisma.appointment.count({ where: { shopId: shopA } })).toBe(0);
  });

  it('la caducidad se mide con la hora del servidor', async () => {
    // `offerAuthorises` es la regla explícita; confiar en el reloj del cliente permitiría
    // aceptar una oferta vencida retrasando el teléfono.
    const vencida = { status: 'offered', expiresAt: new Date(AHORA.getTime() - 1000) };
    expect(offerAuthorises(vencida, AHORA)).toBe(false);

    const viva = { status: 'offered', expiresAt: new Date(AHORA.getTime() + 1000) };
    expect(offerAuthorises(viva, AHORA)).toBe(true);
  });

  it('una oferta cancelada no autoriza aunque no haya vencido', async () => {
    expect(offerAuthorises(
      { status: 'cancelled', expiresAt: new Date(AHORA.getTime() + minutos(10)) },
      AHORA,
    )).toBe(false);
  });

  it('expirar es idempotente', async () => {
    await ofertaPara(clientes[0]);
    const despues = new Date(AHORA.getTime() + minutos(20));

    const a = await expireStaleOffers(prisma, { shopId: shopA }, despues);
    const b = await expireStaleOffers(prisma, { shopId: shopA }, despues);

    expect(a.expired).toBe(1);
    expect(b.expired).toBe(0);
  });
});

describe('T39 — cita creada manualmente mientras existe oferta', () => {
  it('la aceptación falla y no duplica la cita', async () => {
    // Escenario del plan: recepción reserva el hueco a mano mientras la oferta vive.
    const { offerId } = await ofertaPara(clientes[0]);

    await prisma.appointment.create({
      data: {
        shopId: shopA, professionalId: proA, serviceId: srvA,
        startTime: HUECO, endTime: HUECO_FIN, status: 'SCHEDULED',
        clientName: 'Reserva de recepción', clientWhatsApp: '+18095550000',
      },
    });

    const r = await acceptOffer(prisma, { shopId: shopA }, {
      offerId, clientId: clientes[0],
    }, { now: AHORA });

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('SLOT_NO_LONGER_AVAILABLE');
    // Sigue habiendo una sola cita: la manual.
    expect(await prisma.appointment.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('cancelar las ofertas de un hueco cubierto evita el rechazo tardío', async () => {
    const { offerId } = await ofertaPara(clientes[0]);

    const r = await cancelOffersForSlot(
      prisma, { shopId: shopA }, { professionalId: proA, startTime: HUECO }, 'slot_filled',
    );

    expect(r.cancelled).toBe(1);
    const row = await prisma.slotOffer.findUniqueOrThrow({ where: { id: offerId } });
    expect(row.status).toBe('cancelled');
    expect(row.cancelReason).toBe('slot_filled');
  });
});

describe('T39 — aceptación correcta', () => {
  it('crea la cita y marca la entrada como cubierta', async () => {
    const { offerId, entryId } = await ofertaPara(clientes[0]);

    const r = await acceptOffer(prisma, { shopId: shopA }, {
      offerId, clientId: clientes[0],
    }, { now: AHORA });

    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.appointmentId).toBeTruthy();
      const offer = await prisma.slotOffer.findUniqueOrThrow({ where: { id: offerId } });
      expect(offer.status).toBe('accepted');
      expect(offer.appointmentId).toBe(r.appointmentId);

      const entry = await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: entryId } });
      expect(entry.status).toBe('fulfilled');
    }
  });

  it('reintentar la aceptación devuelve la misma cita', async () => {
    const { offerId } = await ofertaPara(clientes[0]);

    const a = await acceptOffer(prisma, { shopId: shopA }, {
      offerId, clientId: clientes[0],
    }, { now: AHORA });
    const b = await acceptOffer(prisma, { shopId: shopA }, {
      offerId, clientId: clientes[0],
    }, { now: AHORA });

    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(b.appointmentId).toBe(a.appointmentId);
      expect(b.reused).toBe(true);
    }
    expect(await prisma.appointment.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('la base impide una oferta aceptada sin cita', async () => {
    const { offerId } = await ofertaPara(clientes[0]);
    await expect(
      prisma.slotOffer.update({
        where: { id: offerId },
        data: { status: 'accepted', appointmentId: null },
      }),
    ).rejects.toThrow();
  });
});

describe('T39 — aislamiento y titularidad', () => {
  it('una oferta dirigida a otra persona se comporta como inexistente', async () => {
    // Decir «no es tuya» confirmaría que existe y para quién.
    const { offerId } = await ofertaPara(clientes[0]);

    const r = await acceptOffer(prisma, { shopId: shopA }, {
      offerId, clientId: clientes[1],
    }, { now: AHORA });

    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('OFFER_NOT_FOUND');
      expect(r.alternatives).toEqual([]);
    }
    expect(await prisma.appointment.count({ where: { shopId: shopA } })).toBe(0);
  });

  it('otra clínica no puede aceptar la oferta', async () => {
    const { offerId } = await ofertaPara(clientes[0]);

    const r = await acceptOffer(prisma, { shopId: shopB }, {
      offerId, clientId: clientes[0],
    }, { now: AHORA });

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('OFFER_NOT_FOUND');
  });

  it('cancelar ofertas de otra clínica no hace nada', async () => {
    await ofertaPara(clientes[0]);

    const r = await cancelOffersForSlot(
      prisma, { shopId: shopB }, { professionalId: proA, startTime: HUECO }, 'slot_filled',
    );

    expect(r.cancelled).toBe(0);
    expect(await prisma.slotOffer.count({
      where: { shopId: shopA, status: 'offered' },
    })).toBe(1);
  });
});
