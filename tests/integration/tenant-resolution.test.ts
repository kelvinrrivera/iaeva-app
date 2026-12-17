/**
 * T04 — Resolución de tenant activo y membresía (SEC-01, SEC-02).
 *
 * `lib/auth-middleware.ts` resuelve hoy el tenant con:
 *
 *     let membership = await prisma.membership.findFirst({ where: { userId: user.id } });
 *
 * El comentario del código lo dice sin rodeos: «Get user's active shop (first one)».
 *
 * Eso tiene tres consecuencias que estas pruebas fijan como contrato del módulo nuevo
 * `lib/tenancy/context.ts`:
 *
 *  1. **No hay tenant activo.** `findFirst` SIN `orderBy` deja el resultado a merced del
 *     orden físico de filas de PostgreSQL, que cambia tras un UPDATE. Una persona que
 *     trabaja en dos clínicas puede acabar operando sobre la equivocada, sin haber pedido
 *     ningún cambio.
 *  2. **No se puede revocar el acceso.** `Membership` no tiene ningún campo de estado, así
 *     que despedir a alguien exige BORRAR la fila y con ella el historial de quién hizo
 *     qué. SEC-02 («membresía revocada durante sesión») no es implementable tal cual.
 *  3. **La ruta por teléfono es una vía de suplantación.** Si no encuentra membresía por
 *     `userId`, busca un `User` por número de teléfono y usa SU membresía. El plan avisa:
 *     «vinculación por teléfono/email solo tras prueba de titularidad».
 *
 * Estas pruebas se escriben contra el contrato deseado, no contra el comportamiento
 * actual. Datos sintéticos.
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
import { resolveTenant } from '@/lib/tenancy/context';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let userId: string;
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

  shopA = (await prisma.shop.create({ data: { name: 'Clínica Alfa' } })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica Beta' } })).id;

  // Una profesional que trabaja en DOS clínicas: el caso que rompe `findFirst`.
  userId = (
    await prisma.user.create({
      data: {
        // `User.id` es el UID de Supabase Auth: no tiene default, se suministra.
        id: 'user_sintetico_dos_sedes',
        email: 'profesional@ejemplo-sintetico.test',
        name: 'Dra. Dos Sedes',
      },
    })
  ).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.membership.deleteMany({});
});

describe('resolveTenant — tenant activo explícito', () => {
  it('con una sola membresía, resuelve ese tenant', async () => {
    await prisma.membership.create({ data: { userId, shopId: shopA, role: 'ORG_ADMIN' } });

    const ctx = await resolveTenant(prisma, { userId });

    expect(ctx.ok).toBe(true);
    if (!ctx.ok) return;
    expect(ctx.context.shopId).toBe(shopA);
    expect(ctx.context.role).toBe('ORG_ADMIN');
  });

  it('con varias membresías y sin tenant solicitado, NO elige una al azar', async () => {
    await prisma.membership.create({ data: { userId, shopId: shopA, role: 'ORG_ADMIN' } });
    await prisma.membership.create({ data: { userId, shopId: shopB, role: 'PROFESSIONAL' } });

    const ctx = await resolveTenant(prisma, { userId });

    // Elegir "la primera" es lo que hace el código actual y es precisamente el defecto:
    // el resultado depende del orden físico de filas. Debe exigirse una elección.
    expect(ctx.ok).toBe(false);
    if (ctx.ok) return;
    expect(ctx.code).toBe('TENANT_SELECTION_REQUIRED');
    expect(ctx.availableShopIds?.sort()).toEqual([shopA, shopB].sort());
  });

  it('respeta el tenant solicitado cuando hay membresía válida', async () => {
    await prisma.membership.create({ data: { userId, shopId: shopA, role: 'ORG_ADMIN' } });
    await prisma.membership.create({ data: { userId, shopId: shopB, role: 'PROFESSIONAL' } });

    const ctx = await resolveTenant(prisma, { userId, requestedShopId: shopB });

    expect(ctx.ok).toBe(true);
    if (!ctx.ok) return;
    expect(ctx.context.shopId).toBe(shopB);
    // El rol debe ser el de ESA clínica, no el de la otra.
    expect(ctx.context.role).toBe('PROFESSIONAL');
  });

  it('rechaza un tenant solicitado sin membresía, aunque el shop exista', async () => {
    await prisma.membership.create({ data: { userId, shopId: shopA, role: 'ORG_ADMIN' } });

    const ctx = await resolveTenant(prisma, { userId, requestedShopId: shopB });

    expect(ctx.ok).toBe(false);
    if (ctx.ok) return;
    expect(ctx.code).toBe('FORBIDDEN');
  });

  it('rechaza cuando el usuario no tiene ninguna membresía', async () => {
    const ctx = await resolveTenant(prisma, { userId });
    expect(ctx.ok).toBe(false);
    if (ctx.ok) return;
    expect(ctx.code).toBe('NO_MEMBERSHIP');
  });
});

describe('SEC-02 — revocación de membresía', () => {
  it('una membresía revocada no da acceso, sin borrar el historial', async () => {
    await prisma.membership.create({
      data: { userId, shopId: shopA, role: 'PROFESSIONAL', status: 'REVOKED' },
    });

    const ctx = await resolveTenant(prisma, { userId, requestedShopId: shopA });

    expect(ctx.ok).toBe(false);
    if (ctx.ok) return;

    // `NO_MEMBERSHIP`, no `FORBIDDEN`: al estar revocada la única membresía, no queda
    // ninguna activa. Además es la respuesta más discreta — `FORBIDDEN` insinuaría que
    // esa clínica existe y que la persona tuvo relación con ella.
    expect(ctx.code).toBe('NO_MEMBERSHIP');

    // La fila sigue existiendo: revocar no puede exigir destruir la trazabilidad de
    // quién hizo qué mientras tuvo acceso.
    expect(await prisma.membership.count({ where: { userId, shopId: shopA } })).toBe(1);
  });

  it('una membresía revocada no cuenta para la selección de tenant', async () => {
    await prisma.membership.create({ data: { userId, shopId: shopA, role: 'ORG_ADMIN' } });
    await prisma.membership.create({
      data: { userId, shopId: shopB, role: 'PROFESSIONAL', status: 'REVOKED' },
    });

    // Solo queda una membresía activa: no debe pedirse elección.
    const ctx = await resolveTenant(prisma, { userId });

    expect(ctx.ok).toBe(true);
    if (!ctx.ok) return;
    expect(ctx.context.shopId).toBe(shopA);
  });
});

describe('T04 — no hay suplantación por teléfono', () => {
  it('no resuelve tenant a partir del teléfono de OTRO usuario', async () => {
    // El middleware actual, si no encuentra membresía por userId, busca un User por
    // número de teléfono y usa su membresía. Dos cuentas que compartan número (o un
    // número reasignado por la operadora) darían acceso a la clínica ajena.
    const otro = await prisma.user.create({
      data: {
        id: 'user_sintetico_otro',
        email: 'otro@ejemplo-sintetico.test',
        name: 'Otra Persona',
        phoneNumber: '+18095550000',
      },
    });
    await prisma.membership.create({
      data: { userId: otro.id, shopId: shopB, role: 'ORG_ADMIN' },
    });

    // `userId` no tiene ninguna membresía, pero comparte número de teléfono.
    const ctx = await resolveTenant(prisma, { userId, phone: '+18095550000' });

    expect(ctx.ok).toBe(false);
    if (ctx.ok) return;
    expect(ctx.code).toBe('NO_MEMBERSHIP');
  });
});

describe('T04 — el contexto no filtra datos de otros tenants', () => {
  it('el contexto resuelto solo contiene el shop activo', async () => {
    await prisma.membership.create({ data: { userId, shopId: shopA, role: 'ORG_ADMIN' } });
    await prisma.membership.create({ data: { userId, shopId: shopB, role: 'PROFESSIONAL' } });

    const ctx = await resolveTenant(prisma, { userId, requestedShopId: shopA });

    expect(ctx.ok).toBe(true);
    if (!ctx.ok) return;
    expect(JSON.stringify(ctx.context)).not.toContain(shopB);
  });
});

describe('E2E-C1 — un paciente (CUSTOMER) no es personal de la clínica', () => {
  it('una membresía CUSTOMER no resuelve tenant de panel', async () => {
    await prisma.membership.create({ data: { userId, shopId: shopA, role: 'CUSTOMER' } });

    const ctx = await resolveTenant(prisma, { userId });

    expect(ctx.ok).toBe(false);
    if (ctx.ok) return;
    expect(ctx.code).toBe('NO_MEMBERSHIP');
  });

  it('una membresía CUSTOMER no cuenta para la selección de tenant', async () => {
    await prisma.membership.create({ data: { userId, shopId: shopA, role: 'CUSTOMER' } });
    await prisma.membership.create({ data: { userId, shopId: shopB, role: 'PROFESSIONAL' } });

    const ctx = await resolveTenant(prisma, { userId });

    expect(ctx.ok).toBe(true);
    if (!ctx.ok) return;
    expect(ctx.context.shopId).toBe(shopB);
  });
});
