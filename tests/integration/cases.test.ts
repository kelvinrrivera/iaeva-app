/**
 * T36 / CONT-01 — Casos administrativos y bandeja de pendientes.
 *
 * El requisito más concreto del plan: «Verificar **20 reclamaciones simultáneas**: una
 * gana, el resto recibe conflicto; ningún caso desaparece en el cambio de turno».
 *
 * Sin control de concurrencia, veinte personas pulsando «atender» reciben veinte
 * confirmaciones, y dos recepcionistas acaban llamando al mismo paciente para lo mismo.
 *
 * Datos sintéticos.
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
  createCase,
  claimCase,
  resolveCase,
  listPendingCases,
} from '@/lib/cases/service';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let clientA: string;

const AHORA = new Date('2026-09-22T12:00:00Z');

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({ data: { name: 'Clínica A' } })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica B' } })).id;
  clientA = (await prisma.client.create({
    data: { shopId: shopA, name: 'Paciente A', phoneNumber: '+18095551111' },
  })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.administrativeCase.deleteMany({});
});

// Función, no constante: `shopA` se asigna en `beforeAll`, y una constante a nivel de
// módulo capturaría `undefined`.
const ctxA = () => ({ shopId: shopA, actorId: 'user_recepcion_1' });

describe('CONT-01 — veinte reclamaciones simultáneas', () => {
  it('solo una gana; el resto recibe conflicto', async () => {
    const c = await createCase(prisma, ctxA(), {
      clientId: clientA,
      type: 'booking_incomplete',
      nextAction: 'Llamar para completar la reserva',
    });

    // Veinte personas pulsan «atender» a la vez, todas con la misma revisión leída.
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        claimCase(prisma, { shopId: shopA, actorId: `user_${i}` }, {
          caseId: c.id,
          expectedRevision: c.revision,
        }),
      ),
    );

    const ganadores = results.filter((r) => r.kind === 'applied');
    const conflictos = results.filter((r) => r.kind === 'conflict');

    expect(ganadores).toHaveLength(1);
    expect(conflictos).toHaveLength(19);
  });

  it('el caso queda con un único responsable', async () => {
    const c = await createCase(prisma, ctxA(), { clientId: clientA, type: 'admin_question' });

    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        claimCase(prisma, { shopId: shopA, actorId: `user_${i}` }, {
          caseId: c.id, expectedRevision: c.revision,
        }),
      ),
    );

    const row = await prisma.administrativeCase.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.status).toBe('claimed');
    expect(row.assigneeId).toBeTruthy();
    expect(row.revision).toBe(1); // exactamente un cambio aplicado
  });

  it('ningún caso desaparece', async () => {
    const c = await createCase(prisma, ctxA(), { clientId: clientA, type: 'admin_question' });

    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        claimCase(prisma, { shopId: shopA, actorId: `user_${i}` }, {
          caseId: c.id, expectedRevision: c.revision,
        }),
      ),
    );

    expect(await prisma.administrativeCase.count({ where: { shopId: shopA } })).toBe(1);
  });
});

describe('T36 — idempotencia frente a conflicto', () => {
  it('reclamar dos veces la misma persona no es un error', async () => {
    const c = await createCase(prisma, ctxA(), { clientId: clientA, type: 'admin_question' });

    const primero = await claimCase(prisma, ctxA(), { caseId: c.id, expectedRevision: 0 });
    expect(primero.kind).toBe('applied');

    // Doble clic: no es un cambio, pero tampoco un fallo que asustar al usuario.
    const segundo = await claimCase(prisma, ctxA(), { caseId: c.id, expectedRevision: 0 });
    expect(segundo.kind).toBe('already_applied');
  });

  it('otra persona sí recibe conflicto', async () => {
    const c = await createCase(prisma, ctxA(), { clientId: clientA, type: 'admin_question' });
    await claimCase(prisma, ctxA(), { caseId: c.id, expectedRevision: 0 });

    const otra = await claimCase(
      prisma, { shopId: shopA, actorId: 'user_otro' }, { caseId: c.id, expectedRevision: 0 },
    );
    expect(otra.kind).toBe('conflict');
  });

  it('una revisión desactualizada no aplica el cambio', async () => {
    const c = await createCase(prisma, ctxA(), { clientId: clientA, type: 'admin_question' });
    await claimCase(prisma, ctxA(), { caseId: c.id, expectedRevision: 0 });

    const r = await resolveCase(prisma, ctxA(), { caseId: c.id, expectedRevision: 0 });
    expect(r.kind).toBe('conflict');
  });
});

describe('T36 — aislamiento entre clínicas', () => {
  it('conocer el id de un caso de otra clínica no permite reclamarlo', async () => {
    const c = await createCase(prisma, ctxA(), { clientId: clientA, type: 'admin_question' });

    const r = await claimCase(
      prisma, { shopId: shopB, actorId: 'user_b' }, { caseId: c.id, expectedRevision: 0 },
    );

    expect(r.kind).toBe('conflict');
    const row = await prisma.administrativeCase.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.assigneeId).toBeNull();
  });

  it('la bandeja de A no muestra casos de B', async () => {
    await createCase(prisma, { shopId: shopB, actorId: 'user_b' }, { type: 'admin_question' });

    const pendientes = await listPendingCases(prisma, { shopId: shopA }, { now: AHORA });
    expect(pendientes).toHaveLength(0);
  });
});

describe('T36 — varios casos por paciente', () => {
  it('un paciente puede tener dos gestiones abiertas a la vez', async () => {
    // La etapa no es global por teléfono: se puede estar reprogramando una cita y además
    // tener una pregunta administrativa sin cerrar.
    await createCase(prisma, ctxA(), { clientId: clientA, type: 'reschedule_pending' });
    await createCase(prisma, ctxA(), { clientId: clientA, type: 'admin_question' });

    const pendientes = await listPendingCases(prisma, { shopId: shopA }, { now: AHORA });
    expect(pendientes).toHaveLength(2);
  });
});

describe('T36 — bandeja de pendientes', () => {
  it('marca los vencidos y calcula el tiempo pendiente', async () => {
    const vencido = await prisma.administrativeCase.create({
      data: {
        shopId: shopA, type: 'no_show_followup', status: 'open',
        dueAt: new Date(AHORA.getTime() - 60 * 60_000),
        createdAt: new Date(AHORA.getTime() - 180 * 60_000),
        updatedAt: AHORA,
      },
    });

    const [caso] = await listPendingCases(prisma, { shopId: shopA }, { now: AHORA });
    expect(caso.id).toBe(vencido.id);
    expect(caso.overdue).toBe(true);
    expect(caso.pendingMinutes).toBe(180);
  });

  it('los resueltos no aparecen en pendientes', async () => {
    const c = await createCase(prisma, ctxA(), { clientId: clientA, type: 'admin_question' });
    await resolveCase(prisma, ctxA(), { caseId: c.id, expectedRevision: 0 });

    expect(await listPendingCases(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(0);
  });

  it('conserva el motivo: distingue fallo de plantilla de silencio del paciente', async () => {
    await createCase(prisma, ctxA(), {
      clientId: clientA, type: 'booking_incomplete', reasonCode: 'template_rejected',
    });

    const [caso] = await listPendingCases(prisma, { shopId: shopA }, { now: AHORA });
    // Sin el motivo, quien atiende no sabe si el paciente no contestó o si el mensaje
    // nunca llegó a salir.
    expect(caso.reasonCode).toBe('template_rejected');
  });
});
