/**
 * T43 — Salud del canal oficial.
 *
 * El plan pide tres escenarios por nombre: «evento repetido, silencio del transporte y
 * recuperación». Los tres están aquí, y el que más importa es el segundo: no saber si Meta
 * responde **no es** saber que el canal está roto.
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
import {
  openIncident,
  resolveAbsentIncidents,
  listOpenIncidents,
  canSendOnOfficialChannel,
  causeFromError,
  causesFromHealthCheck,
  shouldRunActiveCheck,
  ACTIVE_CHECK_INTERVAL_MS,
  type IncidentCause,
} from '@/lib/whatsapp/connection-health';
import { MetaGraphError } from '@/lib/whatsapp/meta-graph';
import type { HealthCheckResult } from '@/lib/whatsapp/health-types';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;

const AHORA = new Date('2026-09-24T12:00:00Z');
const PHONE = '10987654321';

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({ data: { name: 'Clínica A' } })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica B' } })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.channelIncident.deleteMany({});
});

const ctxA = () => ({ shopId: shopA });

function vacio(): HealthCheckResult {
  return {
    canReceive: true, canSend: true, ready: true,
    critical: [], warnings: [], recoverable: [],
  };
}

describe('T43 — evento repetido', () => {
  it('cien chequeos con el mismo fallo son un incidente', async () => {
    for (let i = 0; i < 100; i++) {
      await openIncident(prisma, ctxA(), { cause: 'token_revoked', phoneNumberId: PHONE });
    }

    const abiertos = await listOpenIncidents(prisma, ctxA());
    expect(abiertos).toHaveLength(1);
    expect(abiertos[0].occurrences).toBe(100);
  });

  it('el contador distingue un parpadeo de un corte sostenido', async () => {
    const primera = await openIncident(prisma, ctxA(), { cause: 'transport_down' });
    expect(primera.isNew).toBe(true);
    expect(primera.occurrences).toBe(1);

    const segunda = await openIncident(prisma, ctxA(), { cause: 'transport_down' });
    expect(segunda.isNew).toBe(false);
    expect(segunda.id).toBe(primera.id);
    expect(segunda.occurrences).toBe(2);
  });

  it('firstSeenAt responde a «¿desde cuándo?»', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' }, AHORA);
    const mas_tarde = new Date(AHORA.getTime() + 3_600_000);
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' }, mas_tarde);

    const [i] = await listOpenIncidents(prisma, ctxA());
    expect(i.firstSeenAt.toISOString()).toBe(AHORA.toISOString());
    expect(i.lastSeenAt.toISOString()).toBe(mas_tarde.toISOString());
  });

  it('dos causas distintas son dos incidentes', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' });
    await openIncident(prisma, ctxA(), { cause: 'payment_missing' });

    expect(await listOpenIncidents(prisma, ctxA())).toHaveLength(2);
  });

  it('la base impide dos incidentes abiertos de la misma causa', async () => {
    const { id } = await openIncident(prisma, ctxA(), { cause: 'token_revoked' });

    // Una inserción directa, saltándose la función, tampoco puede duplicarlo.
    await expect(
      prisma.channelIncident.create({
        data: {
          shopId: shopA, cause: 'token_revoked', severity: 'critical',
          action: 'x', updatedAt: AHORA,
        },
      }),
    ).rejects.toThrow();

    expect((await listOpenIncidents(prisma, ctxA()))[0].id).toBe(id);
  });

  it('dos números de la misma clínica son incidentes distintos', async () => {
    // Una clínica con dos sedes necesita saber cuál está caída.
    await openIncident(prisma, ctxA(), { cause: 'number_restricted', phoneNumberId: '111' });
    await openIncident(prisma, ctxA(), { cause: 'number_restricted', phoneNumberId: '222' });

    expect(await listOpenIncidents(prisma, ctxA())).toHaveLength(2);
  });
});

describe('T43 — silencio del transporte', () => {
  it('un fallo de red no se diagnostica como token revocado', async () => {
    // El fallo que motivó T43: un corte de treinta segundos le decía a la clínica que su
    // token era inválido y que contactara a soporte.
    const err = new MetaGraphError('sin respuesta', 'TRANSPORT_FAILED', 0, {}, 'transport');
    expect(causeFromError(err)).toBe('transport_down');
  });

  it('cada categoría de error lleva a su causa', async () => {
    const casos: Array<[string, IncidentCause | null]> = [
      ['transport', 'transport_down'],
      ['auth', 'token_revoked'],
      ['permission', 'number_restricted'],
      // De Meta y transitorios: no hay nada que contarle a la clínica.
      ['rate_limit', null],
      ['server', null],
    ];

    for (const [kind, esperado] of casos) {
      const err = new MetaGraphError('x', 'C', 500, {}, kind as never);
      expect(causeFromError(err), kind).toBe(esperado);
    }
  });

  it('un error que no es de Meta no inventa causa', async () => {
    expect(causeFromError(new Error('cualquier cosa'))).toBeNull();
    expect(causeFromError(null)).toBeNull();
  });

  it('un chequeo que falló no cierra nada', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' });

    // No se observó la ausencia de la causa: se observó la ausencia de respuesta.
    const r = await resolveAbsentIncidents(
      prisma, ctxA(), new Set(), 'chequeo 2026-09-24',
      { checkSucceeded: false },
    );

    expect(r.resolved).toBe(0);
    expect(await listOpenIncidents(prisma, ctxA())).toHaveLength(1);
  });

  it('el transporte caído no bloquea el envío', async () => {
    // No saber si Meta responde no es saber que el canal está restringido. Bloquear aquí
    // dejaría a los pacientes sin recordatorios por algo que se arregla solo.
    await openIncident(prisma, ctxA(), { cause: 'transport_down' });

    expect((await canSendOnOfficialChannel(prisma, ctxA())).allowed).toBe(true);
  });

  it('un token revocado sí bloquea', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' });

    const r = await canSendOnOfficialChannel(prisma, ctxA());
    expect(r.allowed).toBe(false);
    expect(r.blockedBy?.cause).toBe('token_revoked');
    // Y el bloqueo viene con qué hacer, no solo con un error.
    expect(r.blockedBy?.action).toMatch(/conectar/i);
  });

  it('falta de pago no corta la respuesta dentro de la ventana', async () => {
    // Limita el envío proactivo, pero responder a quien escribe sigue funcionando.
    // Tratarlo como caída total dejaría pacientes sin respuesta por un tema de facturación.
    await openIncident(prisma, ctxA(), { cause: 'payment_missing' });

    expect((await canSendOnOfficialChannel(prisma, ctxA())).allowed).toBe(true);
  });
});

describe('T43 — recuperación con evidencia', () => {
  it('un chequeo que ya no ve la causa la cierra', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' });

    const r = await resolveAbsentIncidents(
      prisma, ctxA(), new Set(), 'chequeo activo 2026-09-24T13:00Z',
      { checkSucceeded: true, now: AHORA },
    );

    expect(r.resolved).toBe(1);
    expect(await listOpenIncidents(prisma, ctxA())).toHaveLength(0);
  });

  it('cerrar deja constancia de qué lo comprobó', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' });
    await resolveAbsentIncidents(
      prisma, ctxA(), new Set(), 'chequeo activo 2026-09-24T13:00Z',
      { checkSucceeded: true, now: AHORA },
    );

    const i = await prisma.channelIncident.findFirstOrThrow({ where: { shopId: shopA } });
    expect(i.resolvedBy).toBe('chequeo activo 2026-09-24T13:00Z');
    expect(i.resolvedAt).not.toBeNull();
  });

  it('no se puede cerrar sin evidencia', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' });

    await expect(
      resolveAbsentIncidents(prisma, ctxA(), new Set(), '   ', { checkSucceeded: true }),
    ).rejects.toThrow(/comprob/i);
  });

  it('la base impide cerrar sin evidencia', async () => {
    const { id } = await openIncident(prisma, ctxA(), { cause: 'token_revoked' });

    await expect(
      prisma.channelIncident.update({ where: { id }, data: { resolvedAt: AHORA } }),
    ).rejects.toThrow();
  });

  it('solo se cierra la causa que desapareció', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' });
    await openIncident(prisma, ctxA(), { cause: 'payment_missing' });

    // El chequeo sigue viendo la falta de pago.
    await resolveAbsentIncidents(
      prisma, ctxA(), new Set<IncidentCause>(['payment_missing']),
      'chequeo activo', { checkSucceeded: true, now: AHORA },
    );

    const abiertos = await listOpenIncidents(prisma, ctxA());
    expect(abiertos).toHaveLength(1);
    expect(abiertos[0].cause).toBe('payment_missing');
  });

  it('tras cerrar, el mismo fallo abre un incidente nuevo', async () => {
    const primero = await openIncident(prisma, ctxA(), { cause: 'token_revoked' });
    await resolveAbsentIncidents(
      prisma, ctxA(), new Set(), 'ok', { checkSucceeded: true, now: AHORA },
    );

    const segundo = await openIncident(prisma, ctxA(), { cause: 'token_revoked' });

    // Nuevo, no el resucitado: son dos caídas distintas y el histórico debe decirlo.
    expect(segundo.isNew).toBe(true);
    expect(segundo.id).not.toBe(primero.id);
    expect(segundo.occurrences).toBe(1);
    expect(await prisma.channelIncident.count({ where: { shopId: shopA } })).toBe(2);
  });

  it('el envío se desbloquea al cerrarse el incidente', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' });
    expect((await canSendOnOfficialChannel(prisma, ctxA())).allowed).toBe(false);

    await resolveAbsentIncidents(
      prisma, ctxA(), new Set(), 'reconectado', { checkSucceeded: true, now: AHORA },
    );
    expect((await canSendOnOfficialChannel(prisma, ctxA())).allowed).toBe(true);
  });
});

describe('T43 — el estado guardado no prueba conectividad', () => {
  it('la verificación activa está acotada', async () => {
    const reciente = new Date(AHORA.getTime() - 60_000);
    expect(shouldRunActiveCheck(reciente, { now: AHORA })).toBe(false);

    const vieja = new Date(AHORA.getTime() - ACTIVE_CHECK_INTERVAL_MS - 1);
    expect(shouldRunActiveCheck(vieja, { now: AHORA })).toBe(true);
  });

  it('sin chequeo previo, se comprueba', async () => {
    expect(shouldRunActiveCheck(null, { now: AHORA })).toBe(true);
  });

  it('«comprobar ahora» ignora el intervalo', async () => {
    // Cuando alguien acaba de arreglar algo en Meta, esperar cinco minutos es justo lo
    // que no quiere.
    const reciente = new Date(AHORA.getTime() - 1000);
    expect(shouldRunActiveCheck(reciente, { force: true, now: AHORA })).toBe(true);
  });
});

describe('T43 — traducción del chequeo a causas', () => {
  it('un chequeo limpio no produce causas', async () => {
    expect(causesFromHealthCheck(vacio()).size).toBe(0);
  });

  it('los bloqueos se traducen a su causa', async () => {
    const r = vacio();
    r.critical = [
      { code: 'TOKEN_INVALID', severity: 'critical', message: 'x' },
      { code: 'PHONE_BLOCKED', severity: 'critical', message: 'x' },
    ];
    r.warnings = [{ code: 'NO_PAYMENT', severity: 'warning', message: 'x' }];

    const causas = causesFromHealthCheck(r);
    expect(causas).toContain('token_revoked');
    expect(causas).toContain('number_restricted');
    expect(causas).toContain('payment_missing');
  });

  it('un alta en curso no es una avería', async () => {
    // Avisar de esto como incidente enseña a la clínica a ignorar los avisos.
    const r = vacio();
    r.critical = [{ code: 'PHONE_PENDING', severity: 'critical', message: 'x' }];

    expect(causesFromHealthCheck(r).size).toBe(0);
  });
});

describe('T43 — aislamiento entre clínicas', () => {
  it('un incidente de A no se ve desde B', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' });
    expect(await listOpenIncidents(prisma, { shopId: shopB })).toHaveLength(0);
  });

  it('un incidente de A no bloquea el envío de B', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' });
    expect((await canSendOnOfficialChannel(prisma, { shopId: shopB })).allowed).toBe(true);
  });

  it('cerrar en B no cierra lo de A', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked' });
    await resolveAbsentIncidents(
      prisma, { shopId: shopB }, new Set(), 'chequeo de B',
      { checkSucceeded: true, now: AHORA },
    );

    expect(await listOpenIncidents(prisma, ctxA())).toHaveLength(1);
  });

  it('la misma causa en dos clínicas son dos incidentes', async () => {
    await openIncident(prisma, ctxA(), { cause: 'token_revoked', phoneNumberId: PHONE });
    await openIncident(prisma, { shopId: shopB }, { cause: 'token_revoked', phoneNumberId: PHONE });

    expect(await prisma.channelIncident.count()).toBe(2);
  });
});

describe('Incidente «el asistente no está respondiendo»', () => {
  it('un chequeo de Meta correcto no lo cierra: Meta no puede ver si la IA contesta', async () => {
    await openIncident(prisma, ctxA(), { cause: 'assistant_unavailable', severity: 'critical', detail: '401' });
    const r = await resolveAbsentIncidents(prisma, ctxA(), new Set(), 'chequeo de Meta sin problemas');
    expect(r.resolved).toBe(0);
    expect((await listOpenIncidents(prisma, ctxA())).map((i) => i.cause)).toEqual(['assistant_unavailable']);
  });

  it('no impide enviar avisos ni respuestas del equipo', async () => {
    await openIncident(prisma, ctxA(), { cause: 'assistant_unavailable', severity: 'critical' });
    expect((await canSendOnOfficialChannel(prisma, ctxA())).allowed).toBe(true);
  });
});
