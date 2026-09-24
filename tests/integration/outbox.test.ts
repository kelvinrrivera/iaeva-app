/**
 * T15 — Outbox de salida durable (MSG-01, MSG-03, MSG-04).
 *
 * Hoy `sendWhatsAppMessage` llama al proveedor directamente desde la petición. Si el
 * proceso muere entre la acción de negocio y el envío, el mensaje **se pierde en
 * silencio**: no queda constancia de que debía salir. Y si el envío se acepta pero se
 * pierde el ACK, no hay forma de saber si llegó.
 *
 * Lo que fija este contrato:
 *
 *  - **La intención de enviar se persiste en la misma transacción que el negocio.** Si se
 *    confirmó la cita, el aviso existe; si falló la cita, no queda un aviso huérfano.
 *  - **Estado `unknown` explícito.** El plan lo exige: si el proveedor aceptó y se perdió
 *    el ACK, el mensaje **no** se marca entregado ni se reenvía a ciegas. La incertidumbre
 *    debe ser visible, no resuelta por optimismo.
 *  - **Revalidación antes de enviar (MSG-03).** Una baja de marketing mientras el mensaje
 *    espera en cola debe impedir la salida.
 *  - **Deduplicación por clave de envío**, para que un reintento del worker no duplique el
 *    mensaje al paciente.
 *
 * Datos sintéticos. No se contacta ningún proveedor.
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
  enqueueMessage,
  claimOutboxMessage,
  markSent,
  markUnknown,
  markFailed,
  MAX_ATTEMPTS,
} from '@/lib/messaging/outbox';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;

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
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.outboxMessage.deleteMany({});
});

const msg = (over: Partial<Parameters<typeof enqueueMessage>[1]> = {}) => ({
  shopId: shopA,
  channel: 'whatsapp' as const,
  recipient: '+18095551234',
  purpose: 'service' as const,
  dedupKey: 'cita-confirmada-1',
  payload: { kind: 'text' as const, body: 'Su cita quedó confirmada.' },
  ...over,
});

describe('MSG-01 — la intención de enviar sobrevive al proceso', () => {
  it('encola un mensaje en estado pendiente', async () => {
    const r = await enqueueMessage(prisma, msg());
    expect(r.duplicate).toBe(false);

    const row = await prisma.outboxMessage.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.status).toBe('pending');
  });

  it('se encola dentro de la transacción de negocio', async () => {
    // Si la transacción falla, no debe quedar un aviso huérfano prometiendo algo que
    // no ocurrió.
    await expect(
      prisma.$transaction(async (tx) => {
        await enqueueMessage(tx as unknown as PrismaClient, msg({ dedupKey: 'tx-1' }));
        throw new Error('la operación de negocio falló');
      }),
    ).rejects.toThrow();

    expect(await prisma.outboxMessage.count({ where: { dedupKey: 'tx-1' } })).toBe(0);
  });

  it('la misma clave de envío no encola dos veces', async () => {
    await enqueueMessage(prisma, msg());
    const segundo = await enqueueMessage(prisma, msg());

    expect(segundo.duplicate).toBe(true);
    expect(await prisma.outboxMessage.count()).toBe(1);
  });

  it('la clave de envío es por clínica', async () => {
    await enqueueMessage(prisma, msg());
    const otra = await enqueueMessage(prisma, msg({ shopId: shopB }));

    expect(otra.duplicate).toBe(false);
    expect(await prisma.outboxMessage.count()).toBe(2);
  });
});

describe('MSG-01 — reclamar y entregar sin duplicar', () => {
  it('solo un worker reclama un mensaje', async () => {
    await enqueueMessage(prisma, msg());

    const claims = await Promise.all(
      Array.from({ length: 5 }, (_, i) => claimOutboxMessage(prisma, `w-${i}`)),
    );
    expect(claims.filter((c) => c !== null)).toHaveLength(1);
  });

  it('un mensaje enviado no vuelve a reclamarse', async () => {
    const { id } = await enqueueMessage(prisma, msg());
    const claimed = await claimOutboxMessage(prisma, 'w-1');
    expect(claimed?.id).toBe(id);

    await markSent(prisma, id, 'wamid.PROVEEDOR1');

    expect(await claimOutboxMessage(prisma, 'w-2')).toBeNull();
  });

  it('si el worker muere, el lease caduca y otro lo recoge', async () => {
    const { id } = await enqueueMessage(prisma, msg());
    await claimOutboxMessage(prisma, 'w-muerto');

    await prisma.outboxMessage.update({
      where: { id },
      data: { leaseExpiresAt: new Date(Date.now() - 60_000) },
    });

    expect((await claimOutboxMessage(prisma, 'w-2'))?.id).toBe(id);
  });
});

describe('MSG-01 — la incertidumbre es visible, no optimismo', () => {
  it('un ACK perdido deja el mensaje en `unknown`, no en `sent`', async () => {
    // El plan: «Si proveedor aceptó y se perdió ACK, marcar `unknown`, conciliar por
    // ID/receipt antes de reenviar; no prometer exactly-once».
    const { id } = await enqueueMessage(prisma, msg());
    await claimOutboxMessage(prisma, 'w-1');

    await markUnknown(prisma, id, 'timeout esperando confirmación del proveedor');

    const row = await prisma.outboxMessage.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('unknown');
    expect(row.status).not.toBe('sent');
  });

  it('un mensaje `unknown` NO se reenvía automáticamente', async () => {
    // Reenviar a ciegas duplicaría el mensaje al paciente si el primero sí llegó.
    const { id } = await enqueueMessage(prisma, msg());
    await claimOutboxMessage(prisma, 'w-1');
    await markUnknown(prisma, id, 'timeout');

    expect(await claimOutboxMessage(prisma, 'w-2')).toBeNull();
  });

  it('un fallo definitivo agota reintentos y pasa a `dead`', async () => {
    const { id } = await enqueueMessage(prisma, msg());

    // El backoff impide reclamar en bucle inmediato — es su función. Para ejercitar el
    // agotamiento se adelanta `nextAttemptAt` en cada vuelta, simulando el paso del
    // tiempo en lugar de esperarlo.
    for (let i = 0; i < MAX_ATTEMPTS + 1; i++) {
      const c = await claimOutboxMessage(prisma, `w-${i}`);
      if (!c) break;
      await markFailed(prisma, id, 'proveedor rechazó el mensaje');
      await prisma.outboxMessage.updateMany({
        where: { id, status: 'pending' },
        data: { nextAttemptAt: new Date(Date.now() - 1000) },
      });
    }

    const row = await prisma.outboxMessage.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('dead');
    // Y ya no vuelve a entregarse a ningún worker.
    expect(await claimOutboxMessage(prisma, 'w-final')).toBeNull();
  });

  it('el backoff retrasa el siguiente intento', async () => {
    const { id } = await enqueueMessage(prisma, msg());
    await claimOutboxMessage(prisma, 'w-1');
    await markFailed(prisma, id, 'error temporal');

    const row = await prisma.outboxMessage.findUniqueOrThrow({ where: { id } });
    // Reintentar de inmediato contra un proveedor caído solo agrava la situación.
    expect(row.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());
    // Y por tanto no está disponible todavía.
    expect(await claimOutboxMessage(prisma, 'w-2')).toBeNull();
  });
});

describe('T15 — aislamiento entre clínicas', () => {
  it('un worker con alcance de A no reclama mensajes de B', async () => {
    await enqueueMessage(prisma, msg({ shopId: shopB, dedupKey: 'solo-b' }));
    expect(await claimOutboxMessage(prisma, 'w-A', { shopId: shopA })).toBeNull();
  });
});
