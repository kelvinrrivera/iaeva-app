/**
 * Traducción del conflicto de reserva, verificada contra PostgreSQL real (T10, DEF-001).
 *
 * `tests/unit/booking-errors.test.ts` comprueba la clasificación con errores construidos a
 * mano. Eso es útil pero insuficiente: si Prisma envolviera el error de forma distinta a
 * la que supone el test unitario, la traducción fallaría en producción y el paciente
 * seguiría viendo un 500.
 *
 * Esta prueba provoca la violación **de verdad** —con la restricción migrada y dos
 * inserciones solapadas— y comprueba que el error resultante se reconoce y se traduce.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';
import { isSlotOverlapError, toBookingErrorResponse, SLOT_TAKEN } from '@/lib/booking/errors';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopId: string;
let professionalId: string;
let serviceId: string;

const SLOT_START = new Date('2026-11-02T10:00:00.000Z');
const SLOT_END = new Date('2026-11-02T10:30:00.000Z');

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();

  // Camino real de despliegue: las migraciones del repositorio, no `db push`.
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  const shop = await prisma.shop.create({ data: { name: 'Clínica Traducción' } });
  shopId = shop.id;
  professionalId = (
    await prisma.professional.create({ data: { shopId, name: 'Dr. Uno' } })
  ).id;
  serviceId = (
    await prisma.service.create({
      data: { shopId, name: 'Consulta', priceMinor: 4000, duration: 30, serviceType: 'CONSULTATION' },
    })
  ).id;

  // Primera cita: ocupa el hueco.
  await prisma.appointment.create({
    data: {
      shopId, professionalId, serviceId,
      clientName: 'Paciente 1', clientWhatsApp: '+18091110000',
      startTime: SLOT_START, endTime: SLOT_END,
    },
  });
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

/** Intenta reservar el hueco ya ocupado y devuelve el error real que lanza Prisma. */
async function captureOverlapError(): Promise<unknown> {
  try {
    await prisma.appointment.create({
      data: {
        shopId, professionalId, serviceId,
        clientName: 'Paciente 2', clientWhatsApp: '+18092220000',
        startTime: SLOT_START, endTime: SLOT_END,
      },
    });
    throw new Error('la segunda reserva debería haber sido rechazada por la restricción');
  } catch (err) {
    return err;
  }
}

describe('DEF-001 — traducción del conflicto con el error real de PostgreSQL', () => {
  it('el error real de la restricción se reconoce como solape', async () => {
    const error = await captureOverlapError();
    expect(
      isSlotOverlapError(error),
      `el error real no se reconoció: ${(error as Error)?.message}`,
    ).toBe(true);
  });

  it('se traduce a 409 con código SLOT_TAKEN', async () => {
    const error = await captureOverlapError();
    const res = toBookingErrorResponse(error);

    expect(res).not.toBeNull();
    expect(res!.status).toBe(409);
    expect(res!.body.code).toBe(SLOT_TAKEN);
  });

  it('la respuesta no filtra el nombre de la restricción ni jerga de base de datos', async () => {
    const error = await captureOverlapError();
    const text = JSON.stringify(toBookingErrorResponse(error)!.body).toLowerCase();

    expect(text).not.toContain('appointment_no_overlap');
    expect(text).not.toContain('exclusion constraint');
    expect(text).not.toContain('postgres');
    expect(text).not.toContain('prisma');
  });

  it('un error de base de datos que NO es solape sigue sin traducirse', async () => {
    // Violación de clave foránea: un fallo real que debe seguir siendo 500, no 409.
    let fkError: unknown;
    try {
      await prisma.appointment.create({
        data: {
          shopId, professionalId: 'no-existe', serviceId,
          clientName: 'X', clientWhatsApp: '+1', startTime: SLOT_START, endTime: SLOT_END,
        },
      });
    } catch (err) {
      fkError = err;
    }

    expect(fkError).toBeDefined();
    expect(isSlotOverlapError(fkError)).toBe(false);
    expect(toBookingErrorResponse(fkError)).toBeNull();
  });
});
