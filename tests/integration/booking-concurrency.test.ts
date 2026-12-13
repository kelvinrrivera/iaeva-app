/**
 * BOOK-01 — Reservas concurrentes sobre el mismo hueco (matriz 05-VALIDACION).
 *
 * Resultado exigido por la matriz: «50 reservas concurrentes del mismo slot → Una reserva;
 * 49 conflictos, cero dobles citas». Tolerancia cero (05-VALIDACION §3).
 *
 * Qué comprueba este fichero
 * --------------------------
 * 1. Que el patrón actual del código (comprobar-y-después-insertar, sin transacción) SÍ
 *    produce doble reserva bajo concurrencia real. No se asume: se reproduce.
 * 2. Que una restricción de exclusión de PostgreSQL con `btree_gist` sobre el intervalo
 *    `[startTime, endTime)` lo impide, dejando exactamente una cita.
 *
 * Por qué así
 * -----------
 * la antigua ruta `create-optimized` (eliminada) consulta solapes con `findFirst` y
 * después hace `create`, sin transacción ni bloqueo. Entre ambas operaciones cabe otra
 * petición: es una condición de carrera («check-then-act»). Además,
 * `app/api/appointments/route.ts` **no comprueba solapes en absoluto**.
 *
 * La especificación (01-ESPECIFICACION §6) pide intervalo semiabierto `[inicio, fin)` y
 * restricción de exclusión en PostgreSQL donde el proveedor admita `btree_gist`. Aquí se
 * demuestra que esa defensa funciona y que la actual no.
 *
 * Esta prueba documenta un defecto **abierto**: la restricción todavía NO está en
 * `prisma/schema.prisma`. El test la aplica sobre la base efímera para demostrar la
 * solución antes de migrarla (T03/T10).
 *
 * Datos sintéticos. Sin datos reales de pacientes.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  pushSchema,
  type EphemeralDatabase,
} from './setup';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopId: string;
let professionalId: string;
let serviceId: string;

/** Hueco en disputa: todas las peticiones intentan reservar exactamente este intervalo. */
const SLOT_START = new Date('2026-10-05T09:00:00.000Z');
const SLOT_END = new Date('2026-10-05T09:30:00.000Z');

/** Número de intentos simultáneos. La matriz pide 50. */
const CONCURRENT_ATTEMPTS = 50;

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  pushSchema(db.url);
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  const shop = await prisma.shop.create({ data: { name: 'Clínica Concurrencia' } });
  shopId = shop.id;

  const professional = await prisma.professional.create({
    data: { shopId, name: 'Dr. Único' },
  });
  professionalId = professional.id;

  const service = await prisma.service.create({
    data: {
      shopId,
      name: 'Consulta',
      priceMinor: 4000,
      duration: 30,
      serviceType: 'CONSULTATION',
    },
  });
  serviceId = service.id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.appointment.deleteMany({ where: { shopId } });
});

/**
 * Reproduce el patrón del código actual: comprobar solape y después crear, sin
 * transacción ni bloqueo. Reproduce deliberadamente la antigua ruta `create-optimized` (eliminada).
 */
async function bookWithCurrentPattern(label: string): Promise<'created' | 'conflict'> {
  const existing = await prisma.appointment.findFirst({
    where: {
      professionalId,
      status: { not: 'CANCELLED' },
      OR: [
        { AND: [{ startTime: { lte: SLOT_START } }, { endTime: { gt: SLOT_START } }] },
        { AND: [{ startTime: { lt: SLOT_END } }, { endTime: { gte: SLOT_END } }] },
        { AND: [{ startTime: { gte: SLOT_START } }, { endTime: { lte: SLOT_END } }] },
      ],
    },
  });

  if (existing) return 'conflict';

  await prisma.appointment.create({
    data: {
      shopId,
      professionalId,
      serviceId,
      clientName: `Paciente ${label}`,
      clientWhatsApp: `+1809000${label.padStart(4, '0')}`,
      startTime: SLOT_START,
      endTime: SLOT_END,
    },
  });
  return 'created';
}

/**
 * Aplica la restricción de exclusión que pide 01-ESPECIFICACION §6.
 *
 * Intervalo semiabierto `[startTime, endTime)`: dos citas que se tocan en el borde
 * (09:00–09:30 y 09:30–10:00) NO se consideran solapadas, que es el comportamiento
 * correcto para una agenda.
 *
 * Se excluyen las canceladas mediante un índice parcial: una cita cancelada no debe
 * bloquear el hueco.
 */
async function applyExclusionConstraint(): Promise<void> {
  await prisma.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS btree_gist');
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "Appointment"
    ADD CONSTRAINT appointment_no_overlap
    EXCLUDE USING gist (
      "professionalId" WITH =,
      tsrange("startTime", "endTime", '[)') WITH &&
    )
    WHERE (status <> 'CANCELLED')
  `);
}

async function dropExclusionConstraint(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'ALTER TABLE "Appointment" DROP CONSTRAINT IF EXISTS appointment_no_overlap',
  );
}

describe('BOOK-01 — estado actual del código (defecto abierto)', () => {
  it('el patrón comprobar-y-crear produce DOBLE RESERVA bajo concurrencia', async () => {
    const results = await Promise.all(
      Array.from({ length: CONCURRENT_ATTEMPTS }, (_, i) =>
        bookWithCurrentPattern(String(i)).catch(() => 'conflict' as const),
      ),
    );

    const created = results.filter((r) => r === 'created').length;
    const stored = await prisma.appointment.count({ where: { shopId } });

    // Se documenta el defecto tal cual es: más de una cita sobre el mismo hueco.
    // Si algún día esto deja de cumplirse porque se añadió protección, esta prueba
    // fallará y obligará a mover el caso a la sección "corregido".
    expect(created).toBeGreaterThan(1);
    expect(stored).toBeGreaterThan(1);
    expect(stored).toBe(created);
  });
});

describe('BOOK-01 — con restricción de exclusión (solución propuesta)', () => {
  beforeEach(async () => {
    await dropExclusionConstraint();
    await prisma.appointment.deleteMany({ where: { shopId } });
    await applyExclusionConstraint();
  });

  afterAll(async () => {
    await dropExclusionConstraint();
  });

  it('50 intentos concurrentes dejan exactamente UNA cita', async () => {
    const results = await Promise.all(
      Array.from({ length: CONCURRENT_ATTEMPTS }, (_, i) =>
        bookWithCurrentPattern(String(i))
          .then(() => 'created' as const)
          .catch(() => 'conflict' as const),
      ),
    );

    const created = results.filter((r) => r === 'created').length;
    const conflicts = results.filter((r) => r === 'conflict').length;
    const stored = await prisma.appointment.count({ where: { shopId } });

    expect(stored).toBe(1);
    expect(created).toBe(1);
    expect(conflicts).toBe(CONCURRENT_ATTEMPTS - 1);
  });

  it('permite citas contiguas: [09:00,09:30) y [09:30,10:00) no solapan', async () => {
    // Intervalo semiabierto: tocarse en el borde no es solaparse.
    await prisma.appointment.create({
      data: {
        shopId, professionalId, serviceId,
        clientName: 'Paciente 1', clientWhatsApp: '+18090001111',
        startTime: SLOT_START, endTime: SLOT_END,
      },
    });

    await expect(
      prisma.appointment.create({
        data: {
          shopId, professionalId, serviceId,
          clientName: 'Paciente 2', clientWhatsApp: '+18090002222',
          startTime: SLOT_END,
          endTime: new Date('2026-10-05T10:00:00.000Z'),
        },
      }),
    ).resolves.toBeDefined();

    expect(await prisma.appointment.count({ where: { shopId } })).toBe(2);
  });

  it('bloquea un solape parcial (09:15 dentro de [09:00,09:30))', async () => {
    await prisma.appointment.create({
      data: {
        shopId, professionalId, serviceId,
        clientName: 'Paciente 1', clientWhatsApp: '+18090001111',
        startTime: SLOT_START, endTime: SLOT_END,
      },
    });

    await expect(
      prisma.appointment.create({
        data: {
          shopId, professionalId, serviceId,
          clientName: 'Paciente 2', clientWhatsApp: '+18090002222',
          startTime: new Date('2026-10-05T09:15:00.000Z'),
          endTime: new Date('2026-10-05T09:45:00.000Z'),
        },
      }),
    ).rejects.toThrow();

    expect(await prisma.appointment.count({ where: { shopId } })).toBe(1);
  });

  it('otro profesional SÍ puede ocupar el mismo horario', async () => {
    // La restricción es por profesional, no por clínica: dos consultas en paralelo
    // con profesionales distintos son legítimas.
    const otro = await prisma.professional.create({
      data: { shopId, name: 'Dra. Segunda' },
    });

    await prisma.appointment.create({
      data: {
        shopId, professionalId, serviceId,
        clientName: 'Paciente 1', clientWhatsApp: '+18090001111',
        startTime: SLOT_START, endTime: SLOT_END,
      },
    });

    await expect(
      prisma.appointment.create({
        data: {
          shopId, professionalId: otro.id, serviceId,
          clientName: 'Paciente 2', clientWhatsApp: '+18090002222',
          startTime: SLOT_START, endTime: SLOT_END,
        },
      }),
    ).resolves.toBeDefined();

    expect(await prisma.appointment.count({ where: { shopId } })).toBe(2);
  });

  it('una cita CANCELADA no bloquea el hueco', async () => {
    await prisma.appointment.create({
      data: {
        shopId, professionalId, serviceId,
        clientName: 'Paciente 1', clientWhatsApp: '+18090001111',
        startTime: SLOT_START, endTime: SLOT_END,
        status: 'CANCELLED',
      },
    });

    await expect(
      prisma.appointment.create({
        data: {
          shopId, professionalId, serviceId,
          clientName: 'Paciente 2', clientWhatsApp: '+18090002222',
          startTime: SLOT_START, endTime: SLOT_END,
        },
      }),
    ).resolves.toBeDefined();
  });
});
