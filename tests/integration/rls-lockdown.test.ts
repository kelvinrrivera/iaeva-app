/**
 * Cierre de la API de datos de Supabase (revisión de seguridad 2026-12-22, C1).
 *
 * En producción, `anon` y `authenticated` tenían todos los privilegios sobre las tablas de
 * `public` y 54 de 62 no tenían RLS. La clave anónima es pública (va en el navegador), así
 * que cualquiera podía leer o borrar datos de pacientes por la API REST de Supabase.
 *
 * La app habla con la base como `postgres` (se salta RLS), así que el cierre no la afecta.
 * Lo único que sí lee tablas como `authenticated` es la política de Realtime
 * `inbox_channel_read`, que consulta "Membership": esa lectura debe seguir funcionando,
 * limitada a las filas del propio usuario.
 *
 * Aquí se reproduce el entorno de Supabase en lo que importa: los roles `anon` y
 * `authenticated`, los privilegios por defecto que Supabase les concede y `auth.uid()`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { Pool, type PoolClient } from 'pg';
import { createEphemeralDatabase, type EphemeralDatabase } from './setup';

let db: EphemeralDatabase;
let pool: Pool;

const USER_A = '11111111-1111-1111-1111-111111111111';
const USER_B = '22222222-2222-2222-2222-222222222222';

/** Lo que Supabase trae de serie antes de cualquier migración de la app. */
const SUPABASE_BASELINE = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $f$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated;
`;

/** Ejecuta `fn` dentro de una transacción con el rol y el usuario de un JWT de Supabase. */
async function asRole<T>(
  role: 'anon' | 'authenticated',
  sub: string | null,
  fn: (c: PoolClient) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [sub ?? '']);
    await c.query(`SET LOCAL ROLE ${role}`);
    return await fn(c);
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    c.release();
  }
}

/** La condición exacta de la política `inbox_channel_read` para un canal dado. */
const REALTIME_CHECK = `
SELECT EXISTS (
  SELECT 1 FROM "Membership" m
  WHERE m."userId" = auth.uid()::text
    AND m."shopId" = substring($1 from 'private-inbox:(.*)')
    AND m."status" = 'ACTIVE'
    AND m."role"::text IN ('SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER', 'PROFESSIONAL', 'RECEPTIONIST')
) AS ok`;

beforeAll(async () => {
  db = createEphemeralDatabase();
  execFileSync('psql', [db.url, '-v', 'ON_ERROR_STOP=1', '-q', '-c', SUPABASE_BASELINE], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  pool = new Pool({ connectionString: db.url, max: 4 });

}, 120_000);

afterAll(async () => {
  await pool?.end();
  db?.drop();
});

describe('cierre de la API de datos de Supabase', () => {
  it('todas las tablas de public tienen RLS activado', async () => {
    const { rows } = await pool.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity`,
    );
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it('anon y authenticated no tienen privilegios sobre tablas de public, salvo SELECT de Membership', async () => {
    const { rows } = await pool.query<{ grantee: string; table_name: string; privilege_type: string }>(
      `SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
       WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')
       ORDER BY 1, 2, 3`,
    );
    expect(rows).toEqual([
      { grantee: 'authenticated', table_name: 'Membership', privilege_type: 'SELECT' },
    ]);
  });

  it('anon no puede leer pacientes', async () => {
    await expect(asRole('anon', null, (c) => c.query('SELECT * FROM "Client" LIMIT 1'))).rejects.toThrow(
      /permission denied/,
    );
  });

  it('un usuario autenticado no puede leer clínicas ni borrar citas', async () => {
    await expect(asRole('authenticated', USER_A, (c) => c.query('SELECT * FROM "Shop"'))).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      asRole('authenticated', USER_A, (c) => c.query('DELETE FROM "Appointment"')),
    ).rejects.toThrow(/permission denied/);
  });

  it('una tabla creada después tampoco queda abierta', async () => {
    await pool.query('CREATE TABLE "ZzFutureTable" (id int)');
    try {
      await expect(asRole('anon', null, (c) => c.query('SELECT * FROM "ZzFutureTable"'))).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await pool.query('DROP TABLE "ZzFutureTable"');
    }
  });

  describe('la política de Realtime sigue funcionando', () => {
    let shopA: string;
    let shopB: string;

    beforeAll(async () => {
      shopA = await createShopWithMember(USER_A);
      shopB = await createShopWithMember(USER_B);
    });

    it('el miembro activo puede escuchar el canal de su clínica', async () => {
      const ok = await asRole('authenticated', USER_A, (c) => c.query(REALTIME_CHECK, [`private-inbox:${shopA}`]));
      expect(ok.rows[0].ok).toBe(true);
    });

    it('no puede escuchar el canal de otra clínica', async () => {
      const ok = await asRole('authenticated', USER_A, (c) => c.query(REALTIME_CHECK, [`private-inbox:${shopB}`]));
      expect(ok.rows[0].ok).toBe(false);
    });

    it('solo ve sus propias membresías', async () => {
      const r = await asRole('authenticated', USER_A, (c) => c.query('SELECT "userId" FROM "Membership"'));
      expect(r.rows.map((x) => x.userId)).toEqual([USER_A]);
    });

    it('anon no ve ninguna membresía', async () => {
      await expect(asRole('anon', null, (c) => c.query('SELECT * FROM "Membership"'))).rejects.toThrow(
        /permission denied/,
      );
    });
  });
});

/** Crea un usuario, una clínica mínima y su membresía ACTIVE ORG_ADMIN. */
async function createShopWithMember(userId: string): Promise<string> {
  const { PrismaPg } = await import('@prisma/adapter-pg');
  const { PrismaClient } = await import('@prisma/client');
  const p = new PrismaClient({ adapter: new PrismaPg({ connectionString: db.url }) });
  try {
    await p.user.create({ data: { id: userId, email: `${userId.slice(0, 8)}@test.local` } });
    const shop = await p.shop.create({ data: { name: `Clínica ${userId.slice(0, 4)}` } });
    await p.membership.create({
      data: { userId, shopId: shop.id, role: 'ORG_ADMIN', status: 'ACTIVE' },
    });
    return shop.id;
  } finally {
    await p.$disconnect();
  }
}
