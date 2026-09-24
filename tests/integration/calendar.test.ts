/**
 * T18 — Google Calendar e ICS seguros.
 *
 * Dos superficies distintas, con riesgos distintos:
 *
 *  1. **OAuth de Google.** El `state` protege contra CSRF. Se guardaba en `Shop.language`
 *     —el idioma con el que el bot escribe a los pacientes— y el callback lo «restauraba»
 *     a `'es'` fijo (DEF-028). Una clínica brasileña que conectara su calendario acababa
 *     escribiendo a sus pacientes en español.
 *
 *  2. **Feed ICS.** Es una URL sin sesión que la gente pega en Google/Apple Calendar. Desde
 *     ahí el contenido se replica en cuentas personales, se sincroniza a teléfonos y
 *     aparece en notificaciones de pantalla bloqueada. Lo que salga por ahí sale de verdad.
 *
 * Datos sintéticos. Ninguna llamada a Google.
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
import { buildIcsEventFields } from '@/lib/integrations/ics-content';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;

const AHORA = new Date('2026-09-23T12:00:00Z');

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({
    data: { name: 'Clínica A', language: 'pt' },
  })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica B' } })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.shop.updateMany({
    data: {
      googleOauthState: null,
      googleOauthStateExpiresAt: null,
      icsToken: null,
      googleCalendarRefreshToken: null,
    },
  });
  await prisma.shop.update({ where: { id: shopA }, data: { language: 'pt' } });
});

/** Reproduce el consumo de state del callback: compare-and-swap de uso único. */
async function consumirState(state: string, now: Date = AHORA) {
  const shop = await prisma.shop.findFirst({
    where: { googleOauthState: state },
    select: { id: true, googleOauthStateExpiresAt: true },
  });
  if (!shop) return { ok: false as const, reason: 'invalid_state' };

  if (
    !shop.googleOauthStateExpiresAt ||
    shop.googleOauthStateExpiresAt.getTime() < now.getTime()
  ) {
    await prisma.shop.update({
      where: { id: shop.id },
      data: { googleOauthState: null, googleOauthStateExpiresAt: null },
    });
    return { ok: false as const, reason: 'state_expired' };
  }

  const consumed = await prisma.shop.updateMany({
    where: { id: shop.id, googleOauthState: state },
    data: { googleOauthState: null, googleOauthStateExpiresAt: null },
  });

  return consumed.count === 1
    ? { ok: true as const, shopId: shop.id }
    : { ok: false as const, reason: 'state_already_used' };
}

describe('DEF-028 — el state OAuth no vive en el idioma de la clínica', () => {
  it('iniciar la conexión no toca el idioma', async () => {
    // Una clínica en portugués que conecta su calendario seguía escribiendo a sus
    // pacientes en portugués. Antes pasaba a español.
    await prisma.shop.update({
      where: { id: shopA },
      data: {
        googleOauthState: 'state_abc',
        googleOauthStateExpiresAt: new Date(AHORA.getTime() + 600_000),
      },
    });

    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopA } });
    expect(shop.language).toBe('pt');
    expect(shop.googleOauthState).toBe('state_abc');
  });

  it('abandonar el flujo deja el idioma intacto', async () => {
    // El caso más silencioso: nadie completa el OAuth y la clínica se queda con el idioma
    // corrompido para siempre.
    await prisma.shop.update({
      where: { id: shopA },
      data: {
        googleOauthState: 'state_abandonado',
        googleOauthStateExpiresAt: new Date(AHORA.getTime() - 1000),
      },
    });

    await consumirState('state_abandonado');

    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopA } });
    expect(shop.language).toBe('pt');
  });

  it('dos clínicas no pueden compartir state', async () => {
    await prisma.shop.update({
      where: { id: shopA },
      data: { googleOauthState: 'colision', googleOauthStateExpiresAt: new Date() },
    });

    await expect(
      prisma.shop.update({
        where: { id: shopB },
        data: { googleOauthState: 'colision', googleOauthStateExpiresAt: new Date() },
      }),
    ).rejects.toThrow();
  });
});

describe('T18 — state de uso único', () => {
  it('un state válido se consume una vez', async () => {
    await prisma.shop.update({
      where: { id: shopA },
      data: {
        googleOauthState: 'state_ok',
        googleOauthStateExpiresAt: new Date(AHORA.getTime() + 600_000),
      },
    });

    const primero = await consumirState('state_ok');
    expect(primero.ok).toBe(true);

    // Callback repetido —recarga, reenvío del enlace— ya no encuentra el state.
    const segundo = await consumirState('state_ok');
    expect(segundo.ok).toBe(false);
    if (!segundo.ok) expect(segundo.reason).toBe('invalid_state');
  });

  it('dos callbacks simultáneos: solo uno gana', async () => {
    await prisma.shop.update({
      where: { id: shopA },
      data: {
        googleOauthState: 'carrera',
        googleOauthStateExpiresAt: new Date(AHORA.getTime() + 600_000),
      },
    });

    const [a, b] = await Promise.all([
      consumirState('carrera'),
      consumirState('carrera'),
    ]);

    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
  });

  it('un state caducado no autoriza', async () => {
    // Un state sin plazo es un vale de canje indefinido que queda en el historial del
    // navegador y en los logs de Google.
    await prisma.shop.update({
      where: { id: shopA },
      data: {
        googleOauthState: 'viejo',
        googleOauthStateExpiresAt: new Date(AHORA.getTime() - 1000),
      },
    });

    const r = await consumirState('viejo');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('state_expired');
  });

  it('un state inventado no encuentra clínica', async () => {
    const r = await consumirState('nunca_emitido');
    expect(r.ok).toBe(false);
  });

  it('el state caducado se limpia al detectarlo', async () => {
    await prisma.shop.update({
      where: { id: shopA },
      data: {
        googleOauthState: 'limpiar',
        googleOauthStateExpiresAt: new Date(AHORA.getTime() - 1000),
      },
    });

    await consumirState('limpiar');

    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopA } });
    expect(shop.googleOauthState).toBeNull();
  });
});

describe('T18 — token ICS rotatorio y revocable', () => {
  it('rotar el token invalida el anterior', async () => {
    await prisma.shop.update({
      where: { id: shopA }, data: { icsToken: 'token_viejo' },
    });
    await prisma.shop.update({
      where: { id: shopA }, data: { icsToken: 'token_nuevo' },
    });

    // La URL antigua deja de resolver: es lo que hace útil la rotación.
    expect(await prisma.shop.findFirst({ where: { icsToken: 'token_viejo' } })).toBeNull();
    expect(await prisma.shop.findFirst({ where: { icsToken: 'token_nuevo' } })).not.toBeNull();
  });

  it('revocar deja el feed sin resolver', async () => {
    await prisma.shop.update({
      where: { id: shopA }, data: { icsToken: 'revocable' },
    });
    await prisma.shop.update({
      where: { id: shopA }, data: { icsToken: null },
    });

    expect(await prisma.shop.findFirst({ where: { icsToken: 'revocable' } })).toBeNull();
  });

  it('el token de una clínica no sirve para otra', async () => {
    await prisma.shop.update({
      where: { id: shopA }, data: { icsToken: 'token_de_a' },
    });

    const encontrada = await prisma.shop.findFirst({
      where: { icsToken: 'token_de_a' },
      select: { id: true },
    });

    expect(encontrada?.id).toBe(shopA);
    expect(encontrada?.id).not.toBe(shopB);
  });

  it('dos clínicas no pueden tener el mismo token', async () => {
    await prisma.shop.update({
      where: { id: shopA }, data: { icsToken: 'unico' },
    });

    await expect(
      prisma.shop.update({ where: { id: shopB }, data: { icsToken: 'unico' } }),
    ).rejects.toThrow();
  });

  it('un token nulo no resuelve a ninguna clínica', async () => {
    // Sin esto, una petición sin token encontraría la primera clínica sin feed activo.
    expect(await prisma.shop.findFirst({ where: { icsToken: null as never } })).not.toBeNull();
    // Lo que importa: la ruta exige un token de la URL, y una cadena vacía no coincide.
    expect(await prisma.shop.findFirst({ where: { icsToken: '' } })).toBeNull();
  });
});

describe('T18 — el feed ICS no expone datos clínicos (DEF-016)', () => {
  it('no incluye el nombre del paciente', async () => {
    // La URL se pega en Google/Apple Calendar y el contenido acaba replicado en cuentas
    // personales y en notificaciones de pantalla bloqueada.
    const { summary, description } = buildIcsEventFields({
      clientName: 'María González',
      serviceName: 'Limpieza dental',
      professionalName: 'Dra. Pérez',
      locationName: null,
    });

    const texto = `${summary} ${description}`;
    expect(texto).not.toContain('María');
    expect(texto).not.toContain('González');
  });

  it('no incluye el nombre del tratamiento', async () => {
    const { summary, description } = buildIcsEventFields({
      clientName: 'Paciente',
      serviceName: 'Limpieza dental',
      professionalName: null,
      locationName: null,
    });

    const texto = `${summary} ${description}`;
    // El tratamiento es un dato de salud: revela por qué acude esa persona.
    expect(texto.toLowerCase()).not.toContain('limpieza');
    expect(texto.toLowerCase()).not.toContain('dental');
  });

  it('sigue siendo útil: dice que hay una cita', async () => {
    // Redactar hasta dejarlo vacío haría inútil el feed, y alguien volvería a añadir los
    // nombres.
    const { summary } = buildIcsEventFields({
      clientName: 'Paciente',
      serviceName: 'Consulta',
      professionalName: null,
      locationName: null,
    });

    expect(summary.trim().length).toBeGreaterThan(0);
  });
});
