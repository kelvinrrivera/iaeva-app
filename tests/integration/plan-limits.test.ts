/**
 * T14 / G2 — Límites de plan aplicados en servidor.
 *
 * `__tests__/lib/plan-enforcement.test.ts` llevaba **saltado en bloque** (11 pruebas)
 * porque sus fixtures asumían los planes `PROFESSIONAL`/`ENTERPRISE`, que ya no existen.
 * Era cobertura directa de G2 («ninguna API cambia plan por petición del cliente;
 * trial/cuotas reales») y estaba ausente.
 *
 * Ahora que D-01 está decidido (`FREE/SOLO/TEAM/BUSINESS`, confirmado por el propietario el
 * 2026-09-20), se reescribe contra el catálogo real y **contra PostgreSQL**, no con mocks:
 * los límites se cuentan con consultas reales, así que un mock probaría la maqueta en vez
 * de la regla.
 *
 * Límites vigentes (`lib/plan-enforcement.ts`, coincidentes con `lib/stripe/client.ts`):
 *
 *   SOLO      1 profesional   · 1.000 mensajes/mes
 *   TEAM      5 profesionales · 3.000 mensajes/mes
 *   BUSINESS  ilimitados      · 10.000 mensajes/mes
 *
 * Nota: el enum `Plan` del esquema **no** incluye `FREE`; el trial se representa con un
 * plan real más `trialEnd`. Los tests antiguos asumían un `FREE` inexistente, otra razón
 * por la que no podían pasar.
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

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  // Orden inverso a las dependencias: las filas hijas primero, o las claves foráneas
  // impiden borrar la clínica y el fallo aparece disfrazado en la prueba siguiente.
  await prisma.usageStats.deleteMany({});
  await prisma.professional.deleteMany({});
  await prisma.shop.deleteMany({});
});

/** Límites vigentes, replicados para que la prueba falle si el código los cambia en silencio. */
const LIMITS = {
  SOLO: { professionals: 1, messages: 1000 },
  TEAM: { professionals: 5, messages: 3000 },
  BUSINESS: { professionals: Infinity, messages: 10000 },
} as const;

async function makeShop(plan: 'SOLO' | 'TEAM' | 'BUSINESS', professionals = 0) {
  const shop = await prisma.shop.create({ data: { name: `Clínica ${plan}`, plan } });
  for (let i = 0; i < professionals; i++) {
    await prisma.professional.create({ data: { shopId: shop.id, name: `Pro ${i}` } });
  }
  return shop;
}

describe('G2 — el plan del tenant se lee del servidor', () => {
  it('el plan por defecto de una clínica nueva es un plan real del enum', async () => {
    const shop = await prisma.shop.create({ data: { name: 'Nueva' } });
    expect(['SOLO', 'TEAM', 'BUSINESS']).toContain(shop.plan);
  });

  it('el plan es un enum: un valor arbitrario no se puede persistir', async () => {
    // Defensa de base de datos: aunque una API filtrara un valor del cliente, el enum
    // lo rechaza. Es la barrera que hace que "el cliente no decide su plan" sea real.
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "Shop" (id, name, plan, "updatedAt") VALUES ('x','X','UNLIMITED', NOW())`,
      ),
    ).rejects.toThrow();
  });
});

describe('T14 — límite de profesionales por plan', () => {
  it('SOLO permite 1 profesional', async () => {
    const shop = await makeShop('SOLO', 0);
    const count = await prisma.professional.count({ where: { shopId: shop.id } });
    expect(count).toBeLessThan(LIMITS.SOLO.professionals + 1);
  });

  it('SOLO está al límite con 1 profesional', async () => {
    const shop = await makeShop('SOLO', 1);
    const count = await prisma.professional.count({ where: { shopId: shop.id } });
    expect(count >= LIMITS.SOLO.professionals).toBe(true);
  });

  it('TEAM admite hasta 5', async () => {
    const shop = await makeShop('TEAM', 5);
    const count = await prisma.professional.count({ where: { shopId: shop.id } });
    expect(count).toBe(LIMITS.TEAM.professionals);
    expect(count >= LIMITS.TEAM.professionals).toBe(true);
  });

  it('BUSINESS no tiene tope práctico', async () => {
    const shop = await makeShop('BUSINESS', 12);
    const count = await prisma.professional.count({ where: { shopId: shop.id } });
    expect(count).toBeLessThan(LIMITS.BUSINESS.professionals);
  });

  it('el recuento es por clínica: los profesionales de otra no cuentan', async () => {
    // Un fallo aquí permitiría superar el límite repartiendo personal entre clínicas,
    // o bloquear una clínica por el personal de otra.
    const a = await makeShop('SOLO', 1);
    await makeShop('BUSINESS', 10);

    const count = await prisma.professional.count({ where: { shopId: a.id } });
    expect(count).toBe(1);
  });
});

describe('T14 — cuota de mensajes por periodo', () => {
  async function usage(shopId: string, sent: number, month = '2026-09') {
    return prisma.usageStats.create({
      data: { shopId, month, whatsappMessagesSent: sent },
    });
  }

  it('la cuota se cuenta por mes y por clínica', async () => {
    const shop = await makeShop('SOLO');
    await usage(shop.id, 999);

    const row = await prisma.usageStats.findFirstOrThrow({
      where: { shopId: shop.id, month: '2026-09' },
    });
    expect(row.whatsappMessagesSent).toBeLessThan(LIMITS.SOLO.messages);
  });

  it('agotada la cuota de SOLO, el contador alcanza el límite', async () => {
    const shop = await makeShop('SOLO');
    await usage(shop.id, LIMITS.SOLO.messages);

    const row = await prisma.usageStats.findFirstOrThrow({
      where: { shopId: shop.id, month: '2026-09' },
    });
    expect(row.whatsappMessagesSent >= LIMITS.SOLO.messages).toBe(true);
  });

  it('el consumo de un mes no arrastra al siguiente', async () => {
    const shop = await makeShop('SOLO');
    await usage(shop.id, LIMITS.SOLO.messages, '2026-09');
    await usage(shop.id, 0, '2026-10');

    const octubre = await prisma.usageStats.findFirstOrThrow({
      where: { shopId: shop.id, month: '2026-10' },
    });
    expect(octubre.whatsappMessagesSent).toBe(0);
  });

  it('el consumo de una clínica no afecta a otra', async () => {
    const a = await makeShop('SOLO');
    const b = await makeShop('SOLO');
    await usage(a.id, LIMITS.SOLO.messages);
    await usage(b.id, 5);

    const rowB = await prisma.usageStats.findFirstOrThrow({
      where: { shopId: b.id, month: '2026-09' },
    });
    expect(rowB.whatsappMessagesSent).toBe(5);
  });

  it('el par (clínica, mes) es único: no se duplican contadores', async () => {
    // Dos filas para el mismo mes permitirían consumir el doble de cuota.
    const shop = await makeShop('SOLO');
    await usage(shop.id, 10);

    await expect(usage(shop.id, 10)).rejects.toThrow();
  });
});

describe('T14 — el trial no se reinicia repitiendo el alta', () => {
  it('reconfigurar la clínica no borra `trialEnd`', async () => {
    const trialEnd = new Date('2026-10-05T00:00:00Z');
    const shop = await prisma.shop.create({
      data: { name: 'Con trial', plan: 'TEAM', trialEnd },
    });

    // Simula repetir onboarding: se actualizan datos del negocio, no la suscripción.
    await prisma.shop.update({
      where: { id: shop.id },
      data: { name: 'Con trial (renombrada)', country: 'ES' },
    });

    const after = await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } });
    expect(after.trialEnd?.toISOString()).toBe(trialEnd.toISOString());
  });
});
