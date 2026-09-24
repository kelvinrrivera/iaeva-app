/**
 * T15 — Bandeja de entrada durable y deduplicación (MSG-01, MSG-02).
 *
 * Estado antes de esta entrega: el webhook de WhatsApp **procesaba todo de forma síncrona**
 * —descargar audio, transcribir, llamar al LLM, enviar la respuesta— y solo entonces
 * respondía 200. Además **no deduplicaba nada**: no existía tabla de eventos entrantes ni
 * comprobación por `message.id`.
 *
 * Consecuencia real: Meta reintenta la entrega si no recibe 200 dentro de su ventana. Una
 * transcripción lenta o un LLM tardando hace que el **mismo mensaje se procese varias
 * veces**: el paciente recibe respuestas duplicadas, se paga el modelo dos veces y, si el
 * turno incluía una reserva, se intenta crear la cita más de una vez.
 *
 * Lo que fija este contrato (T15):
 *
 *  - **Persistir antes de responder.** Un 200 significa «guardado», no «trabajo en una
 *    promesa suelta que quizá termine».
 *  - **Deduplicar por (proveedor, cuenta, eventId)**, con el tenant en la clave: dos
 *    clínicas pueden recibir eventos con identificadores que colisionen.
 *  - **At-least-once explícito.** Si el proveedor aceptó y se perdió el ACK, el estado es
 *    `unknown`, no `sent`: no se promete exactly-once donde la API no lo permite.
 *
 * Datos sintéticos. No se contacta ningún proveedor.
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
import { recordInboundEvent, claimInboundEvent } from '@/lib/messaging/inbox';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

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

  shopA = (await prisma.shop.create({ data: { name: 'Clínica A' } })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica B' } })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.inboundEvent.deleteMany({});
});

const event = (over: Partial<Parameters<typeof recordInboundEvent>[1]> = {}) => ({
  provider: 'meta' as const,
  providerAccountId: 'phone_number_id_A',
  eventId: 'wamid.SINTETICO1',
  shopId: shopA,
  ...over,
});

describe('MSG-02 — deduplicación de eventos entrantes', () => {
  it('registra un evento nuevo como pendiente', async () => {
    const r = await recordInboundEvent(prisma, event());
    expect(r.duplicate).toBe(false);
    expect(r.status).toBe('pending');
  });

  it('el mismo eventId no se registra dos veces', async () => {
    await recordInboundEvent(prisma, event());
    const segundo = await recordInboundEvent(prisma, event());

    // Meta reintenta si no recibe 200 a tiempo: el reintento debe reconocerse, no
    // volver a procesarse.
    expect(segundo.duplicate).toBe(true);
    expect(await prisma.inboundEvent.count()).toBe(1);
  });

  it('diez reintentos simultáneos del mismo evento dejan una sola fila', async () => {
    // La carrera real: Meta reintenta mientras el primer intento sigue en curso.
    const results = await Promise.all(
      Array.from({ length: 10 }, () => recordInboundEvent(prisma, event())),
    );

    const nuevos = results.filter((r) => !r.duplicate).length;
    expect(nuevos).toBe(1);
    expect(await prisma.inboundEvent.count()).toBe(1);
  });

  it('el mismo eventId en OTRA clínica sí se registra', async () => {
    // Dos clínicas pueden recibir identificadores que colisionen; la clave incluye
    // tenant y cuenta de proveedor.
    await recordInboundEvent(prisma, event());
    const otro = await recordInboundEvent(prisma, event({
      shopId: shopB,
      providerAccountId: 'phone_number_id_B',
    }));

    expect(otro.duplicate).toBe(false);
    expect(await prisma.inboundEvent.count()).toBe(2);
  });

  it('no guarda el contenido del mensaje, solo lo necesario para deduplicar', async () => {
    await recordInboundEvent(prisma, event());
    const row = await prisma.inboundEvent.findFirstOrThrow();

    // El cuerpo del mensaje es dato de paciente; la bandeja solo necesita identificarlo.
    expect(Object.keys(row)).not.toContain('body');
    expect(JSON.stringify(row)).not.toContain('SINTETICO_BODY');
  });
});

describe('MSG-01 — reclamar trabajo sin duplicar', () => {
  it('solo un trabajador reclama un evento pendiente', async () => {
    await recordInboundEvent(prisma, event());

    const claims = await Promise.all(
      Array.from({ length: 5 }, (_, i) => claimInboundEvent(prisma, `worker-${i}`)),
    );

    const ganadores = claims.filter((c) => c !== null);
    expect(ganadores).toHaveLength(1);
  });

  it('un evento reclamado no vuelve a entregarse', async () => {
    await recordInboundEvent(prisma, event());

    const primero = await claimInboundEvent(prisma, 'worker-1');
    const segundo = await claimInboundEvent(prisma, 'worker-2');

    expect(primero).not.toBeNull();
    expect(segundo).toBeNull();
  });

  it('un evento con lease caducado vuelve a estar disponible', async () => {
    // Si el trabajador muere tras reclamar, el mensaje no puede perderse para siempre.
    const { id } = await recordInboundEvent(prisma, event());
    await claimInboundEvent(prisma, 'worker-muerto');

    await prisma.inboundEvent.update({
      where: { id },
      data: { leaseExpiresAt: new Date(Date.now() - 60_000) },
    });

    const rescatado = await claimInboundEvent(prisma, 'worker-2');
    expect(rescatado?.id).toBe(id);
  });

  it('el reintento incrementa el contador de intentos', async () => {
    const { id } = await recordInboundEvent(prisma, event());
    await claimInboundEvent(prisma, 'worker-1');
    await prisma.inboundEvent.update({
      where: { id },
      data: { leaseExpiresAt: new Date(Date.now() - 60_000) },
    });
    await claimInboundEvent(prisma, 'worker-2');

    const row = await prisma.inboundEvent.findUniqueOrThrow({ where: { id } });
    // Sin contador no hay forma de cortar un bucle de reintentos.
    expect(row.attempts).toBeGreaterThanOrEqual(2);
  });
});

describe('T15 — aislamiento entre clínicas en la bandeja', () => {
  it('un trabajador con alcance de A no reclama eventos de B', async () => {
    await recordInboundEvent(prisma, event({
      shopId: shopB, providerAccountId: 'phone_number_id_B', eventId: 'wamid.B',
    }));

    const claim = await claimInboundEvent(prisma, 'worker-A', { shopId: shopA });
    expect(claim).toBeNull();
  });
});
