/**
 * T14 / BILL-04 — Reserva atómica de cuota.
 *
 * El plan pide verificar «100 envíos concurrentes con 1 unidad». Es el test que importa:
 * comprobar y contar por separado deja una ventana en la que caben todas las peticiones
 * que lleguen a la vez, y un recordatorio masivo envía decenas de mensajes en el mismo
 * segundo.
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
  reserveUsage,
  commitUsage,
  releaseUsage,
  currentMonth,
} from '@/lib/billing/usage-reservation';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;

const AHORA = new Date('2026-10-06T12:00:00Z');
const MES = currentMonth(AHORA);

const ctxA = () => ({ shopId: shopA });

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
  await prisma.usageReservation.deleteMany({});
  await prisma.usageStats.deleteMany({});
});

/** Deja el contador justo en `n` para preparar el escenario. */
async function contadorEn(shopId: string, n: number) {
  await prisma.usageStats.upsert({
    where: { shopId_month: { shopId, month: MES } },
    update: { whatsappMessagesSent: n },
    create: {
      shopId, month: MES,
      whatsappMessagesSent: n, appointmentsCreated: 0, professionalsCount: 0,
    },
  });
}

async function leerContador(shopId: string): Promise<number> {
  const s = await prisma.usageStats.findUnique({
    where: { shopId_month: { shopId, month: MES } },
    select: { whatsappMessagesSent: true },
  });
  return s?.whatsappMessagesSent ?? 0;
}

describe('BILL-04 — 100 concurrentes con 1 unidad', () => {
  it('solo una reserva gana', async () => {
    // El escenario exacto del plan: queda 1 unidad y llegan 100 peticiones a la vez.
    await contadorEn(shopA, 999);

    const intentos = Array.from({ length: 100 }, () =>
      reserveUsage(prisma, ctxA(), 'whatsapp_message', 1000, { now: AHORA }),
    );
    const resultados = await Promise.all(intentos);

    const ganadas = resultados.filter((r) => r.ok);
    expect(ganadas).toHaveLength(1);

    const rechazadas = resultados.filter((r) => !r.ok);
    expect(rechazadas).toHaveLength(99);
    for (const r of rechazadas) {
      if (!r.ok) expect(r.code).toBe('QUOTA_EXCEEDED');
    }
  });

  it('el contador nunca supera el límite', async () => {
    await contadorEn(shopA, 999);

    await Promise.all(
      Array.from({ length: 100 }, () =>
        reserveUsage(prisma, ctxA(), 'whatsapp_message', 1000, { now: AHORA }),
      ),
    );

    // Lo que importa: la clínica no acaba en 1.099 con un plan de 1.000.
    expect(await leerContador(shopA)).toBe(1000);
  });

  it('con sitio para 10, pasan exactamente 10 de 100', async () => {
    await contadorEn(shopA, 990);

    const resultados = await Promise.all(
      Array.from({ length: 100 }, () =>
        reserveUsage(prisma, ctxA(), 'whatsapp_message', 1000, { now: AHORA }),
      ),
    );

    expect(resultados.filter((r) => r.ok)).toHaveLength(10);
    expect(await leerContador(shopA)).toBe(1000);
  });
});

describe('BILL-04 — el límite se respeta', () => {
  it('con cuota disponible se reserva', async () => {
    const r = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, { now: AHORA });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.current).toBe(1);
  });

  it('al llegar al límite se rechaza sin consumir', async () => {
    await contadorEn(shopA, 100);

    const r = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, { now: AHORA });
    expect(r.ok).toBe(false);
    if (!r.ok && r.code === 'QUOTA_EXCEEDED') {
      expect(r.current).toBe(100);
      expect(r.max).toBe(100);
    }

    expect(await leerContador(shopA)).toBe(100);
  });

  it('el motivo dice cuánto se lleva consumido', async () => {
    await contadorEn(shopA, 50);
    const r = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 50, { now: AHORA });
    if (!r.ok && r.code === 'QUOTA_EXCEEDED') {
      expect(r.detail).toMatch(/50 de 50/);
    }
  });

  it('un plan ilimitado no toca la base', async () => {
    // Escribir un contador que nadie lee solo añade contención.
    const r = await reserveUsage(prisma, ctxA(), 'whatsapp_message', Infinity, { now: AHORA });
    expect(r.ok).toBe(true);
    expect(await prisma.usageStats.count({ where: { shopId: shopA } })).toBe(0);
  });
});

describe('BILL-04 — idempotencia', () => {
  it('el mismo operationId no consume dos unidades', async () => {
    // La outbox reintenta, y un reintento no es un mensaje nuevo.
    const a = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, {
      operationId: 'msg-1', now: AHORA,
    });
    const b = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, {
      operationId: 'msg-1', now: AHORA,
    });

    expect(a.ok).toBe(true);
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.code).toBe('ALREADY_RESERVED');

    expect(await leerContador(shopA)).toBe(1);
  });

  it('operaciones distintas sí consumen', async () => {
    await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, { operationId: 'a', now: AHORA });
    await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, { operationId: 'b', now: AHORA });

    expect(await leerContador(shopA)).toBe(2);
  });
});

describe('BILL-04 — soltar lo que no se usó', () => {
  it('un envío fallido devuelve la unidad', async () => {
    // Sin esto, un fallo de red deja consumida una cuota que nadie gastó.
    const r = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, { now: AHORA });
    if (!r.ok) return;

    expect(await leerContador(shopA)).toBe(1);

    const s = await releaseUsage(prisma, ctxA(), r.reservationId, AHORA);
    expect(s.released).toBe(true);
    expect(await leerContador(shopA)).toBe(0);
  });

  it('una reserva confirmada no se suelta', async () => {
    // Eso descontaría una unidad que sí se usó.
    const r = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, { now: AHORA });
    if (!r.ok) return;

    await commitUsage(prisma, ctxA(), r.reservationId, AHORA);
    const s = await releaseUsage(prisma, ctxA(), r.reservationId, AHORA);

    expect(s.released).toBe(false);
    expect(await leerContador(shopA)).toBe(1);
  });

  it('soltar dos veces solo devuelve una unidad', async () => {
    const r = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, { now: AHORA });
    if (!r.ok) return;

    await Promise.all([
      releaseUsage(prisma, ctxA(), r.reservationId, AHORA),
      releaseUsage(prisma, ctxA(), r.reservationId, AHORA),
    ]);

    expect(await leerContador(shopA)).toBe(0);
  });

  it('el contador no queda negativo', async () => {
    // Un contador negativo haría que la cuota pareciera infinita.
    const r = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, { now: AHORA });
    if (!r.ok) return;

    await contadorEn(shopA, 0);
    await releaseUsage(prisma, ctxA(), r.reservationId, AHORA);

    expect(await leerContador(shopA)).toBe(0);
  });

  it('la base impide un contador negativo', async () => {
    await contadorEn(shopA, 0);
    await expect(
      prisma.usageStats.update({
        where: { shopId_month: { shopId: shopA, month: MES } },
        data: { whatsappMessagesSent: -1 },
      }),
    ).rejects.toThrow();
  });
});

describe('BILL-04 — estados excluyentes', () => {
  it('no se puede confirmar y soltar a la vez', async () => {
    const r = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, { now: AHORA });
    if (!r.ok) return;

    await expect(
      prisma.usageReservation.update({
        where: { id: r.reservationId },
        data: { committedAt: AHORA, releasedAt: AHORA },
      }),
    ).rejects.toThrow();
  });

  it('confirmar dos veces no es un error pero solo cuenta una', async () => {
    const r = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, { now: AHORA });
    if (!r.ok) return;

    expect((await commitUsage(prisma, ctxA(), r.reservationId, AHORA)).committed).toBe(true);
    expect((await commitUsage(prisma, ctxA(), r.reservationId, AHORA)).committed).toBe(false);
  });
});

describe('BILL-04 — aislamiento entre clínicas', () => {
  it('la cuota de A no afecta a B', async () => {
    await contadorEn(shopA, 100);

    const r = await reserveUsage(prisma, { shopId: shopB }, 'whatsapp_message', 100, {
      now: AHORA,
    });
    expect(r.ok).toBe(true);
  });

  it('no se suelta una reserva de otra clínica', async () => {
    const r = await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, { now: AHORA });
    if (!r.ok) return;

    const s = await releaseUsage(prisma, { shopId: shopB }, r.reservationId, AHORA);
    expect(s.released).toBe(false);
    expect(await leerContador(shopA)).toBe(1);
  });

  it('el mismo operationId en dos clínicas son reservas distintas', async () => {
    await reserveUsage(prisma, ctxA(), 'whatsapp_message', 100, {
      operationId: 'x', now: AHORA,
    });
    const r = await reserveUsage(prisma, { shopId: shopB }, 'whatsapp_message', 100, {
      operationId: 'x', now: AHORA,
    });

    expect(r.ok).toBe(true);
  });
});

describe('BILL-04 — citas usan el mismo mecanismo', () => {
  it('el contador de citas se reserva igual', async () => {
    const r = await reserveUsage(prisma, ctxA(), 'appointment', 5, { now: AHORA });
    expect(r.ok).toBe(true);

    const s = await prisma.usageStats.findUniqueOrThrow({
      where: { shopId_month: { shopId: shopA, month: MES } },
    });
    expect(s.appointmentsCreated).toBe(1);
    // Y no toca el de mensajes.
    expect(s.whatsappMessagesSent).toBe(0);
  });

  it('veinte concurrentes con sitio para 5', async () => {
    const resultados = await Promise.all(
      Array.from({ length: 20 }, () =>
        reserveUsage(prisma, ctxA(), 'appointment', 5, { now: AHORA }),
      ),
    );

    expect(resultados.filter((r) => r.ok)).toHaveLength(5);
  });
});
