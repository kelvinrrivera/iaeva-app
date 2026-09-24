/**
 * T13 — Webhook de Stripe: duplicados, orden y estado real.
 *
 * Tres fallos que el plan nombra y que la implementación tenía:
 *
 *  1. **«No asignar `active` por cualquier `checkout.session.completed`».** El código
 *     consultaba Stripe para saber *qué plan* era —correcto— pero escribía `active` sin
 *     mirar `sub.status`. Una sesión completada puede quedar en `incomplete` si el banco
 *     pide autenticación (SCA) y el cliente no la termina: la clínica se quedaba con
 *     acceso de pago sin haber pagado.
 *  2. **Sin deduplicación.** Stripe reenvía los webhooks.
 *  3. **Sin control de orden.** Un `checkout.session.completed` retrasado podía devolver a
 *     `active` una suscripción ya cancelada.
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
  shouldProcessEvent,
  markEventProcessed,
  assessSubscription,
  mapSubscriptionStatus,
} from '@/lib/billing/webhook-guard';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;
let shopA: string;

const AHORA = new Date('2026-09-24T12:00:00Z');
const unix = (d: Date) => Math.floor(d.getTime() / 1000);

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));
  shopA = (await prisma.shop.create({ data: { name: 'Clínica A' } })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.stripeEvent.deleteMany({});
  await prisma.shop.update({
    where: { id: shopA },
    data: { subscriptionSyncedAt: null, subscriptionStatus: null },
  });
});

const evento = (id: string, at: Date = AHORA) => ({
  id, type: 'checkout.session.completed', created: unix(at),
});

describe('T13 — una sesión completada NO es una suscripción activa', () => {
  it('`incomplete` no concede acceso', async () => {
    // SCA: el banco pidió autenticación y el cliente no la terminó.
    const r = assessSubscription({ status: 'incomplete' });
    expect(r.entitles).toBe(false);
    expect(r.reason).toMatch(/autenticaci[oó]n|SCA/i);
  });

  it('`past_due` tampoco', async () => {
    // El acceso tras un cobro fallido lo decide la política de gracia, no el webhook.
    expect(assessSubscription({ status: 'past_due' }).entitles).toBe(false);
  });

  it('`active` y `trialing` sí', async () => {
    expect(assessSubscription({ status: 'active' }).entitles).toBe(true);
    expect(assessSubscription({ status: 'trialing' }).entitles).toBe(true);
  });

  it('cancelar al final del periodo SÍ concede acceso', async () => {
    // Pagó el periodo en curso. Cortar antes sería cobrar por algo que no se entrega.
    const r = assessSubscription({ status: 'active', cancel_at_period_end: true });
    expect(r.entitles).toBe(true);
  });

  it('un estado desconocido no concede por defecto', async () => {
    // Si Stripe añade un estado nuevo, no se interpreta como válido.
    const r = assessSubscription({ status: 'estado_futuro' });
    expect(r.entitles).toBe(false);
    expect(r.reason).toMatch(/no reconocido/i);
  });

  it('el mapeo a estado interno distingue los casos', async () => {
    expect(mapSubscriptionStatus('active')).toBe('active');
    expect(mapSubscriptionStatus('incomplete')).toBe('incomplete');
    expect(mapSubscriptionStatus('unpaid')).toBe('suspended');
    expect(mapSubscriptionStatus('inventado')).toBe('unknown');
  });
});

describe('T13 — reenvíos de Stripe', () => {
  it('el mismo evento no se procesa dos veces', async () => {
    const e = evento('evt_1');

    expect((await shouldProcessEvent(prisma, e, shopA)).process).toBe(true);
    await markEventProcessed(prisma, e, shopA, 'processed');

    const segundo = await shouldProcessEvent(prisma, e, shopA);
    expect(segundo.process).toBe(false);
    if (!segundo.process) expect(segundo.reason).toBe('duplicate');
  });

  it('eventos distintos sí se procesan', async () => {
    await markEventProcessed(prisma, evento('evt_1'), shopA, 'processed');
    expect((await shouldProcessEvent(prisma, evento('evt_2'), shopA)).process).toBe(true);
  });

  it('registrar dos veces el mismo evento no falla', async () => {
    // Dos procesos concurrentes pueden intentarlo a la vez.
    const e = evento('evt_concurrente');
    await markEventProcessed(prisma, e, shopA, 'processed');
    await expect(markEventProcessed(prisma, e, shopA, 'processed')).resolves.not.toThrow();

    expect(await prisma.stripeEvent.count({ where: { id: e.id } })).toBe(1);
  });
});

describe('T13 — eventos fuera de orden', () => {
  it('un evento anterior al estado actual se descarta', async () => {
    // El caso que importa: se procesó una cancelación, y llega retrasado un
    // `checkout.session.completed` de minutos antes. Aplicarlo devolvería el acceso.
    await prisma.shop.update({
      where: { id: shopA },
      data: { subscriptionSyncedAt: AHORA, subscriptionStatus: 'canceled' },
    });

    const retrasado = evento('evt_retrasado', new Date(AHORA.getTime() - 5 * 60_000));
    const r = await shouldProcessEvent(prisma, retrasado, shopA);

    expect(r.process).toBe(false);
    if (!r.process) expect(r.reason).toBe('out_of_order');
  });

  it('un evento posterior sí se procesa', async () => {
    await prisma.shop.update({
      where: { id: shopA },
      data: { subscriptionSyncedAt: AHORA },
    });

    const posterior = evento('evt_nuevo', new Date(AHORA.getTime() + 60_000));
    expect((await shouldProcessEvent(prisma, posterior, shopA)).process).toBe(true);
  });

  it('sin estado previo, cualquier evento se procesa', async () => {
    expect((await shouldProcessEvent(prisma, evento('evt_primero'), shopA)).process).toBe(true);
  });

  it('el motivo del descarte explica las dos fechas', async () => {
    await prisma.shop.update({
      where: { id: shopA }, data: { subscriptionSyncedAt: AHORA },
    });

    const r = await shouldProcessEvent(
      prisma, evento('evt_x', new Date(AHORA.getTime() - 1000)), shopA,
    );
    if (!r.process) {
      expect(r.detail).toContain('revertir');
    }
  });
});

describe('T13 — trazabilidad', () => {
  it('se registra el resultado del procesamiento', async () => {
    await markEventProcessed(prisma, evento('evt_reg'), shopA, 'no_entitle:incomplete');

    const row = await prisma.stripeEvent.findUniqueOrThrow({ where: { id: 'evt_reg' } });
    expect(row.outcome).toBe('no_entitle:incomplete');
    expect(row.shopId).toBe(shopA);
  });

  it('conserva cuándo lo emitió Stripe, no cuándo se procesó', async () => {
    // Son distintos, y el de Stripe es el que ordena.
    const emitido = new Date(AHORA.getTime() - 3600_000);
    await markEventProcessed(prisma, evento('evt_t', emitido), shopA, 'processed');

    const row = await prisma.stripeEvent.findUniqueOrThrow({ where: { id: 'evt_t' } });
    expect(row.stripeCreatedAt.getTime()).toBe(emitido.getTime());
    expect(row.processedAt.getTime()).toBeGreaterThan(emitido.getTime());
  });
});
