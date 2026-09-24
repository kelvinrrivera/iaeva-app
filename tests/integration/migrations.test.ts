/**
 * T03 — Migraciones reproducibles.
 *
 * Dos defectos motivaron estas pruebas:
 *
 *  1. **Contaminación en la migración inicial.** `20260830000000_init/migration.sql`
 *     empezaba con una línea que no es SQL, inyectada por una herramienta de entorno:
 *
 *         ◇ injected env (29) from .env.local // tip: ⌁ auth for agents [www.vestauth.com]
 *
 *     Con ella, aplicar la migración desde cero falla con `syntax error at or near "◇"`.
 *     Es decir: **una instalación limpia era imposible**, que es exactamente lo que
 *     G0 exige («instalación limpia; migraciones nuevas […] funcionan»).
 *
 *  2. **Sin protección contra doble reserva.** Ver DEF-001: el esquema no tenía ninguna
 *     restricción de integridad temporal, y 50 reservas concurrentes creaban 48 citas
 *     sobre el mismo hueco.
 *
 * Estas pruebas aplican las migraciones **reales** del repositorio sobre una base vacía,
 * no un `db push` del esquema. Es la única forma de demostrar que el camino que seguiría
 * un despliegue funciona de verdad.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createEphemeralDatabase, type EphemeralDatabase } from './setup';

const MIGRATIONS_DIR = resolve(__dirname, '../../prisma/migrations');

function migrationDirs(): string[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

describe('T03 — higiene de los ficheros de migración', () => {
  it('ninguna migración contiene texto ajeno antes del SQL', () => {
    // Regresión directa del defecto: la primera línea debe ser SQL o comentario SQL,
    // nunca la salida de una herramienta de shell.
    const offenders: string[] = [];

    for (const dir of migrationDirs()) {
      const sql = readFileSync(resolve(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8');
      const firstMeaningful = sql
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 0);

      if (!firstMeaningful) continue;
      const looksLikeSql = /^(--|\/\*|[A-Za-z"(])/.test(firstMeaningful);
      if (!looksLikeSql) offenders.push(`${dir}: ${firstMeaningful.slice(0, 60)}`);
    }

    expect(offenders, `migraciones con texto no SQL al inicio:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('ninguna migración menciona ficheros de entorno ni herramientas de inyección', () => {
    // Señales de que una herramienta escribió en el fichero.
    const markers = ['injected env', '.env.local', 'vestauth', 'tip:'];
    const offenders: string[] = [];

    for (const dir of migrationDirs()) {
      const sql = readFileSync(resolve(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8');
      for (const m of markers) {
        if (sql.includes(m)) offenders.push(`${dir} contiene "${m}"`);
      }
    }

    expect(offenders, offenders.join('\n')).toEqual([]);
  });
});

describe('T03 — instalación limpia desde cero (REL-01)', () => {
  let db: EphemeralDatabase;

  beforeAll(() => {
    db = createEphemeralDatabase();
  });

  afterAll(() => {
    db?.drop();
  });

  it('`prisma migrate deploy` aplica todas las migraciones sobre una base vacía', () => {
    // Si esto falla, ningún entorno nuevo puede instalarse. Es la condición de G0.
    const out = execFileSync(
      'npx',
      ['prisma', 'migrate', 'deploy'],
      {
        env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    // La salida real viene precedida por una línea "◇ injected env …" que escribe una
    // herramienta de entorno de la máquina (el mismo origen de la contaminación que
    // ensuciaba el fichero de migración). Por eso se comprueba el contenido, no el inicio.
    expect(out).toMatch(/migrations? found in prisma\/migrations/i);
    expect(out).not.toMatch(/error/i);
  });

  it('es idempotente: una segunda ejecución no vuelve a aplicar nada', () => {
    const out = execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(out).toMatch(/No pending migrations/i);
  });

  it('crea la restricción de exclusión que impide doble reserva (DEF-001)', () => {
    const constraint = execFileSync(
      'psql',
      [db.url, '-tAc',
        `SELECT conname FROM pg_constraint WHERE conname = 'appointment_no_overlap'`],
      { encoding: 'utf8' },
    ).trim();

    expect(
      constraint,
      'la migración debe crear appointment_no_overlap; sin ella DEF-001 sigue abierto',
    ).toBe('appointment_no_overlap');
  });

  it('la extensión btree_gist queda instalada', () => {
    const ext = execFileSync(
      'psql',
      [db.url, '-tAc', `SELECT extname FROM pg_extension WHERE extname = 'btree_gist'`],
      { encoding: 'utf8' },
    ).trim();
    expect(ext).toBe('btree_gist');
  });
});

describe('T03 — riesgo de despliegue sobre datos existentes', () => {
  /**
   * Una restricción de exclusión NO se puede añadir si la tabla ya contiene filas que la
   * violan: `ALTER TABLE` falla y la migración aborta.
   *
   * Dado que DEF-001 lleva tiempo activo, una base real **puede** contener ya citas
   * solapadas. Esta prueba demuestra el modo de fallo para que el runbook lo contemple,
   * en lugar de descubrirlo durante un despliegue.
   */
  let db: EphemeralDatabase;

  beforeAll(() => {
    db = createEphemeralDatabase();
    execFileSync('npx', ['prisma', 'db', 'push', '--url', db.url, '--accept-data-loss'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  });

  afterAll(() => db?.drop());

  it('la restricción NO puede aplicarse si ya existen citas solapadas', () => {
    const sql = `
      INSERT INTO "Shop" (id, name, "updatedAt") VALUES ('s1', 'Clinica', NOW());
      INSERT INTO "Professional" (id, "shopId", name, "updatedAt")
        VALUES ('p1', 's1', 'Dr', NOW());
      INSERT INTO "Service" (id, "shopId", name, "priceMinor", duration, "serviceType", "updatedAt")
        VALUES ('sv1', 's1', 'C', 4000, 30, 'CONSULTATION', NOW());
      INSERT INTO "Appointment"
        (id, "shopId", "professionalId", "serviceId", "clientName", "clientWhatsApp",
         "startTime", "endTime", "updatedAt")
      VALUES
        ('a1','s1','p1','sv1','A','+1','2026-10-05T09:00:00Z','2026-10-05T09:30:00Z',NOW()),
        ('a2','s1','p1','sv1','B','+2','2026-10-05T09:00:00Z','2026-10-05T09:30:00Z',NOW());
    `;
    execFileSync('psql', [db.url, '-v', 'ON_ERROR_STOP=1', '-c', sql], { stdio: 'pipe' });

    let failed = false;
    let message = '';
    try {
      execFileSync(
        'psql',
        [db.url, '-v', 'ON_ERROR_STOP=1', '-c',
          `CREATE EXTENSION IF NOT EXISTS btree_gist;
           ALTER TABLE "Appointment" ADD CONSTRAINT "appointment_no_overlap"
           EXCLUDE USING gist ("professionalId" WITH =,
             tsrange("startTime","endTime",'[)') WITH &&)
           WHERE ("status" <> 'CANCELLED');`],
        { stdio: 'pipe', encoding: 'utf8' },
      );
    } catch (err) {
      failed = true;
      message = String((err as { stderr?: string }).stderr ?? '');
    }

    expect(failed, 'añadir la restricción sobre datos solapados debe fallar').toBe(true);
    expect(message).toMatch(
      /could not create exclusion constraint|conflicting key value|violates exclusion constraint/i,
    );
  });
});
