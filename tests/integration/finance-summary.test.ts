/**
 * Finanzas: los periodos son los de la clínica, no los del servidor.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import { createEphemeralDatabase, createTestPrismaClient, neutraliseProviderCredentials, type EphemeralDatabase } from './setup';
import { financeSummary } from '@/lib/finance/summary';

let edb: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;
let shopId: string;
const TZ = 'America/Santo_Domingo';
/** Viernes 25 a mediodía en Santo Domingo. */
const NOW = new Date('2026-12-25T16:00:00Z');

beforeAll(async () => {
  neutraliseProviderCredentials();
  edb = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: edb.url, DIRECT_URL: edb.url }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(edb.url));
  shopId = (await prisma.shop.create({ data: { name: 'Clínica', timezone: TZ } })).id;
  const other = (await prisma.shop.create({ data: { name: 'Otra', timezone: TZ } })).id;
  const add = async (shop: string, startTime: string, paid: number | null, status: 'COMPLETED' | 'SCHEDULED' | 'CANCELLED' = 'COMPLETED') => {
    const pro = await prisma.professional.create({ data: { name: 'Dra. Peña', shopId: shop } });
    const service = await prisma.service.create({ data: { name: 'Limpieza', priceMinor: 250000, duration: 30, serviceType: 'CLEANING', shopId: shop } });
    const start = new Date(startTime);
    await prisma.appointment.create({ data: {
      shopId: shop, professionalId: pro.id, serviceId: service.id, clientName: 'Ana', clientWhatsApp: '18495550100',
      startTime: start, endTime: new Date(start.getTime() + 1_800_000), status,
      ...(paid === null ? {} : { paidAt: start, paidAmountMinor: paid, paymentMethod: 'CASH' }),
    } });
  };
  await add(shopId, '2026-12-25T02:00:00Z', 100); // jueves 24, 22:00 en la clínica
  await add(shopId, '2026-12-25T14:00:00Z', 1000); // viernes 25
  await add(shopId, '2026-12-01T02:00:00Z', 5); // 30 de noviembre en la clínica
  await add(shopId, '2027-01-01T03:00:00Z', null, 'SCHEDULED'); // 31 de diciembre, 23:00
  await add(shopId, '2026-12-25T15:00:00Z', null, 'CANCELLED');
  await add(other, '2026-12-25T14:00:00Z', 7777);
});
afterAll(async () => { await disconnect?.(); edb?.drop(); });

describe('resumen de finanzas', () => {
  it('«hoy» es el día de la clínica y solo de esa clínica', async () => {
    const r = await financeSummary(prisma, { id: shopId, timezone: TZ }, 'today', NOW);
    expect(r.summary.totalCollected).toBe(1000);
    expect(r.summary.pendingCount).toBe(0);
    expect(r.dailyChart).toEqual([]);
  });

  it('el mes empieza y acaba en la hora de la clínica', async () => {
    const r = await financeSummary(prisma, { id: shopId, timezone: TZ }, 'month', NOW);
    expect(r.summary.totalCollected).toBe(1100);
    expect(r.summary.totalPending).toBe(250000);
    expect(r.dailyChart).toHaveLength(31);
    expect(r.dailyChart.find((d) => d.date === '2026-12-24')?.collected).toBe(100);
    expect(r.dailyChart.find((d) => d.date === '2026-12-25')?.collected).toBe(1000);
    expect(r.dailyChart.find((d) => d.date === '2026-12-31')?.pending).toBe(250000);
  });

  it('la semana va de lunes a domingo', async () => {
    const r = await financeSummary(prisma, { id: shopId, timezone: TZ }, 'week', NOW);
    expect(r.dailyChart.map((d) => d.date)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']);
  });
});
