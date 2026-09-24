/**
 * T04-c — Listado de clínicas disponibles para elegir tenant activo.
 *
 * T04-b cerró DEF-004 haciendo que `requireAuth` **no adivine** el tenant: con más de una
 * membresía activa y sin la cabecera `x-iaeva-shop-id`, devuelve `shopId: null`.
 *
 * Eso deja un hueco operativo: quien trabaja en dos clínicas necesita saber **entre cuáles
 * puede elegir**, y ese listado tiene que funcionar precisamente cuando todavía no hay
 * tenant resuelto. Si dependiera del tenant activo, sería imposible salir del bloqueo.
 *
 * `listActiveMemberships` es la consulta que alimenta ese selector. Lo que se fija aquí:
 *
 *  - devuelve solo las membresías **activas** de la persona autenticada;
 *  - incluye el nombre de la clínica, para que el selector sea legible;
 *  - **no** filtra por tenant activo (si lo hiciera, no habría forma de elegir);
 *  - no expone datos de clínicas donde la persona no tiene membresía.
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
import { listActiveMemberships } from '@/lib/tenancy/context';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let shopC: string;

const USER = 'user_multi_sede';
const OTHER = 'user_ajeno';

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({ data: { name: 'Clínica Centro' } })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica Norte' } })).id;
  shopC = (await prisma.shop.create({ data: { name: 'Clínica Ajena' } })).id;

  await prisma.user.create({ data: { id: USER, email: 'multi@sintetico.test' } });
  await prisma.user.create({ data: { id: OTHER, email: 'ajeno@sintetico.test' } });

  // Una clínica en la que NO participa la persona: no debe aparecer nunca.
  await prisma.membership.create({
    data: { userId: OTHER, shopId: shopC, role: 'ORG_ADMIN' },
  });
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.membership.deleteMany({ where: { userId: USER } });
});

describe('listActiveMemberships', () => {
  it('devuelve las clínicas donde la persona tiene membresía activa', async () => {
    await prisma.membership.create({ data: { userId: USER, shopId: shopA, role: 'ORG_ADMIN' } });
    await prisma.membership.create({ data: { userId: USER, shopId: shopB, role: 'PROFESSIONAL' } });

    const list = await listActiveMemberships(prisma, USER);

    expect(list).toHaveLength(2);
    expect(list.map((m) => m.shopId).sort()).toEqual([shopA, shopB].sort());
  });

  it('incluye el nombre de la clínica y el rol en cada una', async () => {
    await prisma.membership.create({ data: { userId: USER, shopId: shopA, role: 'ORG_ADMIN' } });

    const [entry] = await listActiveMemberships(prisma, USER);

    // Sin el nombre, el selector mostraría identificadores opacos.
    expect(entry.shopName).toBe('Clínica Centro');
    expect(entry.role).toBe('ORG_ADMIN');
  });

  it('excluye las membresías revocadas o suspendidas', async () => {
    await prisma.membership.create({ data: { userId: USER, shopId: shopA, role: 'ORG_ADMIN' } });
    await prisma.membership.create({
      data: { userId: USER, shopId: shopB, role: 'PROFESSIONAL', status: 'REVOKED' },
    });

    const list = await listActiveMemberships(prisma, USER);

    expect(list).toHaveLength(1);
    expect(list[0].shopId).toBe(shopA);
  });

  it('nunca incluye clínicas de otra persona', async () => {
    await prisma.membership.create({ data: { userId: USER, shopId: shopA, role: 'ORG_ADMIN' } });

    const list = await listActiveMemberships(prisma, USER);

    expect(list.map((m) => m.shopId)).not.toContain(shopC);
    expect(JSON.stringify(list)).not.toContain('Clínica Ajena');
  });

  it('devuelve lista vacía si no hay ninguna membresía activa', async () => {
    const list = await listActiveMemberships(prisma, USER);
    expect(list).toEqual([]);
  });

  it('el orden es estable entre llamadas', async () => {
    await prisma.membership.create({ data: { userId: USER, shopId: shopA, role: 'ORG_ADMIN' } });
    await prisma.membership.create({ data: { userId: USER, shopId: shopB, role: 'PROFESSIONAL' } });

    const first = await listActiveMemberships(prisma, USER);
    // Un UPDATE cambia el orden físico de filas en PostgreSQL.
    await prisma.membership.updateMany({
      where: { userId: USER, shopId: shopA },
      data: { role: 'ORG_ADMIN' },
    });
    const second = await listActiveMemberships(prisma, USER);

    // Un selector que reordena sus opciones entre recargas invita a pulsar la equivocada.
    expect(second.map((m) => m.shopId)).toEqual(first.map((m) => m.shopId));
  });
});
