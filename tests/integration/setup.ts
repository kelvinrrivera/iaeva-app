/**
 * Arranque de la suite de integración (T01).
 *
 * Reglas de seguridad, comprobadas en tiempo de ejecución — no por convención:
 *
 *  1. **Nunca se hereda el entorno del desarrollador.** No se carga `.env.local` ni
 *     `.env`. La URL de la base de datos sale de `INTEGRATION_DATABASE_URL`, una variable
 *     propia de la suite. El plan lo exige: «jamás usar `.env.local` del desarrollador
 *     implícitamente».
 *  2. **Se rechazan destinos que no sean claramente locales y efímeros.** Un host remoto,
 *     un producto gestionado (Supabase, Neon, RDS…) o un nombre de base que no siga el
 *     patrón efímero aborta la suite antes de abrir conexión.
 *  3. **Base nueva por ejecución.** Cada corrida crea su propia base `iaeva_test_<pid>…`
 *     y la destruye al terminar, de modo que ninguna prueba depende de restos de otra.
 *  4. **Sin credenciales de proveedor.** Se fuerzan valores sintéticos para Stripe, Meta y
 *     demás, para que una prueba mal escrita no pueda llamar a un servicio real.
 *
 * Por qué una base real y no un mock: la matriz bloqueante de 05-VALIDACION
 * (BOOK-01 reservas concurrentes, BILL-04 cuotas, SEC-01 aislamiento entre tenants)
 * comprueba transacciones, constraints y niveles de aislamiento. Un mock no puede
 * demostrar ninguna de esas cosas.
 */

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

/** Hosts aceptados: solo bucle local. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '']);

/** Señales de que una URL apunta a un producto gestionado, no a una DB desechable. */
const MANAGED_MARKERS = [
  'supabase.co', 'supabase.com', 'neon.tech', 'rds.amazonaws.com',
  'render.com', 'railway.app', 'planetscale', 'cockroachlabs',
  'digitalocean.com', 'azure.com', 'gcp', 'heroku',
];

export interface EphemeralDatabase {
  /** URL de conexión a la base efímera de esta ejecución. */
  url: string;
  /** Nombre de la base creada. */
  name: string;
  /** Destruye la base. Idempotente. */
  drop: () => void;
}

/**
 * Valida que la URL recibida es un destino local y efímero.
 *
 * Falla cerrado: cualquier cosa que no se pueda demostrar local aborta.
 */
export function assertSafeDatabaseUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('INTEGRATION_DATABASE_URL no es una URL válida.');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error(`Protocolo no soportado: ${url.protocol}. Se espera postgres://`);
  }

  const lower = rawUrl.toLowerCase();
  for (const marker of MANAGED_MARKERS) {
    if (lower.includes(marker)) {
      throw new Error(
        `Destino rechazado: la URL contiene "${marker}", propio de una base gestionada. ` +
          'La suite de integración solo se ejecuta contra PostgreSQL local y efímero.',
      );
    }
  }

  if (!LOCAL_HOSTS.has(url.hostname)) {
    throw new Error(
      `Destino rechazado: host "${url.hostname}" no es local. ` +
        'Use localhost/127.0.0.1 con una base desechable.',
    );
  }

  return url;
}

/** Ejecuta psql contra la base de mantenimiento `postgres`. */
function psqlAdmin(adminUrl: string, sql: string): string {
  return execFileSync('psql', [adminUrl, '-v', 'ON_ERROR_STOP=1', '-tAc', sql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/**
 * Crea una base de datos efímera para esta ejecución y devuelve cómo destruirla.
 *
 * El nombre lleva pid y sufijo aleatorio para que dos corridas en paralelo no colisionen.
 */
export function createEphemeralDatabase(): EphemeralDatabase {
  const raw = process.env.INTEGRATION_DATABASE_URL;
  if (!raw) {
    throw new Error(
      'INTEGRATION_DATABASE_URL no está definida.\n' +
        'La suite de integración NO reutiliza .env.local a propósito.\n' +
        'Ejemplo: INTEGRATION_DATABASE_URL=postgresql://localhost:5432/postgres',
    );
  }

  const url = assertSafeDatabaseUrl(raw);
  const dbName = `iaeva_test_${process.pid}_${randomBytes(4).toString('hex')}`;

  const adminUrl = new URL(url.toString());
  adminUrl.pathname = '/postgres';

  psqlAdmin(adminUrl.toString(), `CREATE DATABASE "${dbName}"`);

  const dbUrl = new URL(url.toString());
  dbUrl.pathname = `/${dbName}`;

  let dropped = false;
  const drop = () => {
    if (dropped) return;
    dropped = true;
    try {
      // Cerrar conexiones abiertas antes de soltar la base.
      psqlAdmin(
        adminUrl.toString(),
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid()`,
      );
      psqlAdmin(adminUrl.toString(), `DROP DATABASE IF EXISTS "${dbName}"`);
    } catch {
      // No enmascarar el fallo real de la prueba por un problema de limpieza.
    }
  };

  return { url: dbUrl.toString(), name: dbName, drop };
}

/**
 * Sustituye cualquier credencial de proveedor por un valor sintético.
 *
 * Si una prueba intentara llamar a Stripe o Meta, fallará con una credencial inválida en
 * lugar de alcanzar un servicio real.
 */
export function neutraliseProviderCredentials(): void {
  const synthetic: Record<string, string> = {
    STRIPE_SECRET_KEY: 'sk_test_INTEGRATION_FAKE_NOT_A_REAL_KEY',
    STRIPE_WEBHOOK_SECRET: 'whsec_INTEGRATION_FAKE',
    STRIPE_PRICE_SOLO: 'price_integration_solo',
    STRIPE_PRICE_TEAM: 'price_integration_team',
    STRIPE_PRICE_BUSINESS: 'price_integration_business',
    WHATSAPP_ACCESS_TOKEN: 'INTEGRATION_FAKE_TOKEN',
    // DEF-007: clave sintética. El módulo de secretos falla cerrado sin ella, y usar una
    // clave real en tests permitiría descifrar datos de producción desde una suite.
    SECRET_ENCRYPTION_KEYS: JSON.stringify({
      integration: Buffer.alloc(32, 9).toString('base64'),
    }),
    SECRET_ENCRYPTION_ACTIVE_KEY: 'integration',
    WHATSAPP_PHONE_NUMBER_ID: '000000000000000',
    OPENAI_API_KEY: 'sk-INTEGRATION_FAKE',
    GOOGLE_AI_API_KEY: 'INTEGRATION_FAKE',
    SUPABASE_SERVICE_ROLE_KEY: 'INTEGRATION_FAKE',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'INTEGRATION_FAKE',
    CRON_SECRET: 'INTEGRATION_FAKE_CRON',
    INTERNAL_API_KEY: 'INTEGRATION_FAKE_INTERNAL',
    NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
  };

  for (const [k, v] of Object.entries(synthetic)) process.env[k] = v;
}

/**
 * Crea un PrismaClient apuntando a la base efímera.
 *
 * Usa el mismo adaptador (`PrismaPg` sobre `pg.Pool`) que `lib/database.ts`, de modo que
 * las pruebas ejercitan la misma ruta de driver que producción. En Prisma 7 la opción
 * `datasources` ya no existe: la URL se fija en el pool.
 *
 * Devuelve también `disconnect`, que cierra cliente y pool. Sin cerrar el pool, la base
 * efímera conserva conexiones abiertas y `DROP DATABASE` falla.
 */
export function createTestPrismaClient(databaseUrl: string): {
  prisma: PrismaClient;
  disconnect: () => Promise<void>;
} {
  const pool = new Pool({ connectionString: databaseUrl, max: 10 });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool), log: ['error'] });

  return {
    prisma,
    disconnect: async () => {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}

/**
 * Aplica el esquema Prisma a la base efímera.
 *
 * Se usa `--url` (Prisma 7) en lugar de exportar `DATABASE_URL`: así la URL de destino es
 * explícita en la llamada y no depende de qué variable haya quedado en el entorno.
 * `--accept-data-loss` es inocuo aquí porque la base acaba de crearse vacía; nunca debe
 * usarse contra datos reales.
 */
export function pushSchema(databaseUrl: string): void {
  execFileSync(
    'npx',
    ['prisma', 'db', 'push', '--url', databaseUrl, '--accept-data-loss'],
    {
      env: { ...process.env, DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    },
  );
}
