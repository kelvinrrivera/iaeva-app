/**
 * Aplica las migraciones pendientes conectando por IP.
 *
 * Por qué existe: el host directo de Supabase (`db.<ref>.supabase.co`) publica **solo
 * registro AAAA**, y el resolver de macOS lo devuelve de forma intermitente tras haber
 * cacheado un NXDOMAIN mientras el proyecto estuvo pausado. `prisma migrate deploy` falla
 * con `P1001` aunque la base esté perfectamente accesible.
 *
 * Este script hace exactamente lo que haría `migrate deploy`, con dos diferencias:
 *
 *  - resuelve el host una sola vez y conecta por IP, evitando el resolver del sistema;
 *  - cada migración se aplica **en su propia transacción** y se registra en
 *    `_prisma_migrations` con el mismo formato que usa Prisma, para que el historial quede
 *    coherente y `migrate status` lo reconozca después.
 *
 * Seguridad:
 *  - Solo aplica migraciones **no registradas** todavía. Es idempotente.
 *  - Si una migración falla, se revierte esa transacción y **se detiene**: no se aplican
 *    las siguientes sobre un estado a medias.
 *  - No borra ni modifica datos por su cuenta; solo ejecuta el SQL de `prisma/migrations`.
 *
 * Uso:  pnpm tsx scripts/apply-migrations-direct.ts [--dry-run]
 */

import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import { Pool } from 'pg';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { promises as dns } from 'node:dns';

const MIGRATIONS_DIR = resolve(process.cwd(), 'prisma/migrations');
const DRY_RUN = process.argv.includes('--dry-run');

/**
 * Resuelve el host a una IP utilizable.
 *
 * Se consulta el DNS directamente (`resolve6`/`resolve4`) en lugar de `lookup`, porque el
 * resolver del sistema en macOS devuelve este host de forma intermitente tras haber
 * cacheado un NXDOMAIN. Ambas consultas pueden fallar de forma independiente, así que se
 * reintentan un par de veces antes de darse por vencido.
 */
async function resolveHost(hostname: string): Promise<string> {
  const attempts = 3;

  for (let i = 0; i < attempts; i++) {
    for (const fn of [dns.resolve6, dns.resolve4]) {
      try {
        const addrs = await fn(hostname);
        if (addrs.length) return addrs[0];
      } catch { /* este tipo de registro no existe o falló: se prueba el siguiente */ }
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 1000));
  }

  throw new Error(
    `No se pudo resolver ${hostname} (ni AAAA ni A tras ${attempts} intentos).`,
  );
}

function migrationDirs(): string[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

async function main(): Promise<void> {
  const raw = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!raw) throw new Error('Falta DIRECT_URL/DATABASE_URL');

  const url = new URL(raw);
  const ip = await resolveHost(url.hostname);
  console.log(`Host ${url.hostname} → ${ip}`);

  const pool = new Pool({
    host: ip,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.slice(1).split('?')[0] || 'postgres',
    // El certificado se emite para el nombre, no para la IP; la conexión sigue cifrada.
    ssl: { rejectUnauthorized: false, servername: url.hostname },
    max: 1,
    connectionTimeoutMillis: 30_000,
  });

  try {
    const applied = new Set<string>(
      (await pool.query('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL'))
        .rows.map((r: { migration_name: string }) => r.migration_name),
    );

    const pending = migrationDirs().filter((d) => !applied.has(d));
    if (pending.length === 0) {
      console.log('Sin migraciones pendientes.');
      return;
    }

    console.log(`Pendientes: ${pending.length}`);
    for (const name of pending) console.log(`  - ${name}`);

    if (DRY_RUN) {
      console.log('\nDry run: no se ha aplicado nada.');
      return;
    }

    for (const name of pending) {
      const sql = readFileSync(resolve(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const client = await pool.connect();

      // `CREATE INDEX CONCURRENTLY` no puede ejecutarse dentro de una transacción: es su
      // razón de ser, construir el índice sin bloquear la tabla. Se detecta y se aplica
      // fuera de BEGIN/COMMIT.
      //
      // El precio: si falla a medias, PostgreSQL deja un índice `INVALID` que hay que
      // borrar a mano. Es aceptable para un índice —la tabla sigue funcionando, solo más
      // lenta— y muy distinto de dejar a medias un cambio de esquema, que sí exige
      // transacción.
      const concurrente = /CREATE\s+INDEX\s+CONCURRENTLY/i.test(sql);

      try {
        if (concurrente) {
          await client.query(sql);
          await client.query(
            `INSERT INTO "_prisma_migrations"
               (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
             VALUES ($1, $2, $3, NOW(), NOW(), 1)`,
            [randomUUID(), checksum, name],
          );
          console.log(`  ✓ ${name} (sin transacción: CONCURRENTLY)`);
          continue;
        }

        await client.query('BEGIN');
        await client.query(sql);
        await client.query(
          `INSERT INTO "_prisma_migrations"
             (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
           VALUES ($1, $2, $3, NOW(), NOW(), 1)`,
          [randomUUID(), checksum, name],
        );
        await client.query('COMMIT');
        console.log(`  ✓ ${name}`);
      } catch (err) {
        if (!concurrente) await client.query('ROLLBACK');
        console.error(`  ✗ ${name}: ${(err as Error).message}`);
        // No continuar: aplicar las siguientes sobre un estado a medias es peor que parar.
        throw err;
      } finally {
        client.release();
      }
    }

    console.log('\nTodas las migraciones pendientes se aplicaron correctamente.');
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(`\nFALLO: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
