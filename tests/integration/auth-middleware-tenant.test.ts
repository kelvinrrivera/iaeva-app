/**
 * T04 — Cierre de DEF-003 (P0) y DEF-004 en `lib/auth-middleware.ts`.
 *
 * `lib/tenancy/context.ts` ya resolvía el tenant correctamente, pero **ninguna ruta lo
 * usaba**: las ~60 rutas autenticadas seguían pasando por `requireAuth`, que conservaba
 * ambos defectos. Un módulo correcto que nadie llama no corrige nada.
 *
 * Todos los helpers del middleware (`withAuth`, `withAuthAndRole`, `requireRole`,
 * `requireShopAccess`) delegan en `requireAuth`, así que corregir ahí cubre a todos los
 * llamadores sin editarlos uno a uno.
 *
 * Estas pruebas ejercitan `resolveAuthenticatedTenant`, la función que `requireAuth` usa
 * ahora para resolver el tenant. Se prueba contra PostgreSQL real porque el defecto vive
 * en las consultas, no en la forma de los tipos.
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
import { resolveAuthenticatedTenant } from '@/lib/auth-middleware';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;

const VICTIM_ID = 'user_victima';
const ATTACKER_ID = 'user_atacante';
const SHARED_PHONE = '+18095557777';

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({ data: { name: 'Clínica Víctima' } })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica Segunda' } })).id;

  // La víctima: tiene el teléfono registrado y es administradora de su clínica.
  await prisma.user.create({
    data: { id: VICTIM_ID, email: 'victima@sintetico.test', phoneNumber: SHARED_PHONE },
  });
  await prisma.membership.create({
    data: { userId: VICTIM_ID, shopId: shopA, role: 'ORG_ADMIN' },
  });

  // El atacante: cuenta distinta, SIN ninguna membresía.
  await prisma.user.create({
    data: { id: ATTACKER_ID, email: 'atacante@sintetico.test' },
  });
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

describe('DEF-003 (P0) — sin suplantación por teléfono', () => {
  it('una sesión con el teléfono de otra persona NO hereda su clínica ni su rol', async () => {
    // Escenario real: la operadora reasigna el número, o se comparte el de recepción.
    // El atacante inicia sesión con SU cuenta, pero presentando ese teléfono.
    const result = await resolveAuthenticatedTenant(prisma, {
      userId: ATTACKER_ID,
      phone: SHARED_PHONE,
    });

    expect(result.shopId, 'no debe heredar la clínica de la víctima').toBeNull();
    expect(result.role, 'no debe heredar el rol ORG_ADMIN de la víctima').toBeNull();
  });

  it('la víctima sí accede a su propia clínica', async () => {
    // La corrección no puede romper el acceso legítimo.
    const result = await resolveAuthenticatedTenant(prisma, {
      userId: VICTIM_ID,
      phone: SHARED_PHONE,
    });

    expect(result.shopId).toBe(shopA);
    expect(result.role).toBe('ORG_ADMIN');
  });
});

describe('DEF-004 — tenant activo determinista', () => {
  beforeEach(async () => {
    await prisma.membership.deleteMany({ where: { userId: ATTACKER_ID } });
  });

  it('con varias membresías devuelve siempre el mismo tenant, no uno al azar', async () => {
    await prisma.membership.create({
      data: { userId: ATTACKER_ID, shopId: shopA, role: 'PROFESSIONAL' },
    });
    await prisma.membership.create({
      data: { userId: ATTACKER_ID, shopId: shopB, role: 'TEAM_LEADER' },
    });

    const first = await resolveAuthenticatedTenant(prisma, { userId: ATTACKER_ID });

    // Un UPDATE cambia el orden físico de filas en PostgreSQL: es justo lo que hacía
    // variar el resultado de `findFirst` sin `orderBy`.
    await prisma.membership.updateMany({
      where: { userId: ATTACKER_ID, shopId: shopA },
      data: { role: 'PROFESSIONAL' },
    });

    const second = await resolveAuthenticatedTenant(prisma, { userId: ATTACKER_ID });

    expect(second.shopId).toBe(first.shopId);
    expect(second.role).toBe(first.role);
  });

  it('respeta el tenant solicitado si hay membresía activa', async () => {
    await prisma.membership.create({
      data: { userId: ATTACKER_ID, shopId: shopA, role: 'PROFESSIONAL' },
    });
    await prisma.membership.create({
      data: { userId: ATTACKER_ID, shopId: shopB, role: 'TEAM_LEADER' },
    });

    const result = await resolveAuthenticatedTenant(prisma, {
      userId: ATTACKER_ID,
      requestedShopId: shopB,
    });

    expect(result.shopId).toBe(shopB);
    // El rol debe ser el de ESA clínica.
    expect(result.role).toBe('TEAM_LEADER');
  });

  it('ignora un tenant solicitado en el que no hay membresía', async () => {
    await prisma.membership.create({
      data: { userId: ATTACKER_ID, shopId: shopA, role: 'PROFESSIONAL' },
    });

    const result = await resolveAuthenticatedTenant(prisma, {
      userId: ATTACKER_ID,
      requestedShopId: shopB,
    });

    // No concede el tenant pedido; tampoco cae silenciosamente en otro.
    expect(result.shopId).toBeNull();
    expect(result.role).toBeNull();
  });
});

describe('SEC-02 — membresía revocada', () => {
  beforeEach(async () => {
    await prisma.membership.deleteMany({ where: { userId: ATTACKER_ID } });
  });

  it('una membresía revocada no da acceso en la siguiente operación', async () => {
    const m = await prisma.membership.create({
      data: { userId: ATTACKER_ID, shopId: shopA, role: 'PROFESSIONAL' },
    });

    const before = await resolveAuthenticatedTenant(prisma, { userId: ATTACKER_ID });
    expect(before.shopId).toBe(shopA);

    await prisma.membership.update({
      where: { id: m.id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });

    const after = await resolveAuthenticatedTenant(prisma, { userId: ATTACKER_ID });
    expect(after.shopId).toBeNull();
    expect(after.role).toBeNull();
  });
});
