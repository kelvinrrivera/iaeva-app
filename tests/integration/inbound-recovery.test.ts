/**
 * T15 — Recuperación de eventos entrantes que quedaron a medias.
 *
 * Estado antes de esta entrega: el webhook registraba cada mensaje como `pending` y lo
 * procesaba en la misma petición, pero **nunca lo marcaba como procesado** y **no guardaba
 * su contenido**. Así que:
 *
 *  - todos los eventos se quedaban `pending` para siempre;
 *  - si la función moría a mitad (timeout del modelo, despliegue), el mensaje se perdía:
 *    el reintento de Meta se descartaba por duplicado y no había nada con qué reprocesar.
 *
 * Lo que fija este contrato:
 *
 *  - el webhook registra el evento **ya reclamado** (`leased`), para que el cron no lo tome
 *    mientras la petición original sigue trabajando — eso sería una respuesta doble;
 *  - el contenido se guarda solo mientras el evento está sin resolver;
 *  - el cron recupera lo que quedó colgado, hasta agotar intentos;
 *  - un mensaje demasiado viejo no se responde fuera de contexto: muere y se avisa.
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
import {
  recordInboundEvent,
  completeInboundEvent,
  failInboundEvent,
  processInboundQueue,
  MAX_ATTEMPTS,
} from '@/lib/messaging/inbox';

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

let seq = 0;
const PAYLOAD = { messages: [{ id: 'x', text: { body: 'SINTETICO_CUERPO' } }] };

function event(over: Partial<Parameters<typeof recordInboundEvent>[1]> = {}) {
  seq += 1;
  return {
    provider: 'meta' as const,
    providerAccountId: 'phone_number_id_A',
    eventId: `wamid.REC${seq}`,
    shopId: shopA,
    payload: PAYLOAD,
    ...over,
  };
}

/** Simula que el trabajador que tenía el evento murió hace un rato. */
async function caducarLease(id: string) {
  await prisma.inboundEvent.update({
    where: { id },
    data: { leaseExpiresAt: new Date(Date.now() - 60_000) },
  });
}

const sinAvisos = async () => {};

describe('registro desde el webhook', () => {
  it('queda reclamado por el webhook, no pendiente', async () => {
    const r = await recordInboundEvent(prisma, event({ claimFor: 'webhook' }));
    const row = await prisma.inboundEvent.findUniqueOrThrow({ where: { id: r.id } });

    expect(row.status).toBe('leased');
    expect(row.leaseOwner).toBe('webhook');
    expect(row.attempts).toBe(1);
    expect(row.leaseExpiresAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('el cron no toca un evento que el webhook sigue procesando', async () => {
    // La carrera que evita registrar como `leased`: si quedara `pending`, el cron podría
    // reclamarlo en mitad del proceso y el paciente recibiría dos respuestas.
    await recordInboundEvent(prisma, event({ claimFor: 'webhook' }));
    const procesados: string[] = [];

    const r = await processInboundQueue(prisma, {
      workerId: 'cron',
      process: async (e) => { procesados.push(e.id); },
      onDead: sinAvisos,
    });

    expect(procesados).toHaveLength(0);
    expect(r.processed).toBe(0);
  });

  it('guarda el contenido mientras el evento está sin resolver', async () => {
    const r = await recordInboundEvent(prisma, event({ claimFor: 'webhook' }));
    const row = await prisma.inboundEvent.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.payload).toEqual(PAYLOAD);
  });
});

describe('cierre del evento', () => {
  it('al completarse queda procesado y se borra el contenido', async () => {
    // Es un mensaje de paciente: no se conserva más allá de lo necesario para reintentar.
    const r = await recordInboundEvent(prisma, event({ claimFor: 'webhook' }));
    await completeInboundEvent(prisma, r.id);

    const row = await prisma.inboundEvent.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.status).toBe('processed');
    expect(row.processedAt).not.toBeNull();
    expect(row.payload).toBeNull();
  });

  it('al morir se borra el contenido', async () => {
    const r = await recordInboundEvent(prisma, event({ claimFor: 'webhook' }));
    await prisma.inboundEvent.update({ where: { id: r.id }, data: { attempts: MAX_ATTEMPTS } });

    const res = await failInboundEvent(prisma, r.id, 'boom');
    const row = await prisma.inboundEvent.findUniqueOrThrow({ where: { id: r.id } });

    expect(res.dead).toBe(true);
    expect(row.status).toBe('dead');
    expect(row.payload).toBeNull();
  });

  it('un fallo con intentos restantes conserva el contenido para reintentar', async () => {
    const r = await recordInboundEvent(prisma, event({ claimFor: 'webhook' }));
    const res = await failInboundEvent(prisma, r.id, 'timeout del modelo');
    const row = await prisma.inboundEvent.findUniqueOrThrow({ where: { id: r.id } });

    expect(res.dead).toBe(false);
    expect(row.status).toBe('pending');
    expect(row.payload).toEqual(PAYLOAD);
    expect(row.lastError).toBe('timeout del modelo');
  });
});

describe('recuperación por el cron', () => {
  it('reprocesa un evento cuyo webhook murió a mitad', async () => {
    const r = await recordInboundEvent(prisma, event({ claimFor: 'webhook' }));
    await caducarLease(r.id);

    const vistos: unknown[] = [];
    const res = await processInboundQueue(prisma, {
      workerId: 'cron',
      process: async (e) => { vistos.push(e.payload); },
      onDead: sinAvisos,
    });

    expect(res.processed).toBe(1);
    // El trabajador recibe el contenido original, que es lo que faltaba para reprocesar.
    expect(vistos).toEqual([PAYLOAD]);
    const row = await prisma.inboundEvent.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.status).toBe('processed');
  });

  it('un fallo vuelve a dejar el evento disponible', async () => {
    const r = await recordInboundEvent(prisma, event({ claimFor: 'webhook' }));
    await caducarLease(r.id);

    const res = await processInboundQueue(prisma, {
      workerId: 'cron',
      process: async () => { throw new Error('proveedor caído'); },
      onDead: sinAvisos,
    });

    expect(res.failed).toBe(1);
    const row = await prisma.inboundEvent.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.status).toBe('pending');
    expect(row.lastError).toContain('proveedor caído');
  });

  it('agotados los intentos, el evento muere y se avisa a su clínica', async () => {
    const r = await recordInboundEvent(prisma, event({ claimFor: 'webhook' }));
    await prisma.inboundEvent.update({
      where: { id: r.id },
      data: { attempts: MAX_ATTEMPTS - 1, status: 'pending', leaseExpiresAt: null },
    });

    const avisos: Array<{ shopId: string; reason: string }> = [];
    const res = await processInboundQueue(prisma, {
      workerId: 'cron',
      process: async () => { throw new Error('sigue fallando'); },
      onDead: async (d) => { avisos.push({ shopId: d.shopId, reason: d.reason }); },
    });

    expect(res.dead).toBe(1);
    expect(avisos).toEqual([{ shopId: shopA, reason: 'exhausted' }]);
  });

  it('no responde a un mensaje viejo: lo da por muerto y avisa', async () => {
    // Contestar horas después a un paciente, fuera de contexto, es peor que no hacerlo
    // y que recepción lo vea.
    const r = await recordInboundEvent(prisma, event({ claimFor: 'webhook' }));
    await caducarLease(r.id);
    await prisma.inboundEvent.update({
      where: { id: r.id },
      data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) },
    });

    const procesados: string[] = [];
    const avisos: string[] = [];
    const res = await processInboundQueue(prisma, {
      workerId: 'cron',
      process: async (e) => { procesados.push(e.id); },
      onDead: async (d) => { avisos.push(d.reason); },
    });

    expect(procesados).toHaveLength(0);
    expect(res.expired).toBe(1);
    expect(avisos).toEqual(['expired']);
    const row = await prisma.inboundEvent.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.status).toBe('dead');
    expect(row.payload).toBeNull();
  });

  it('un evento sin contenido no se puede reprocesar: muere sin llamar al trabajador', async () => {
    // Filas anteriores a esta entrega, o cualquier registro sin payload.
    const r = await recordInboundEvent(prisma, event({ payload: undefined }));
    const procesados: string[] = [];

    const res = await processInboundQueue(prisma, {
      workerId: 'cron',
      process: async (e) => { procesados.push(e.id); },
      onDead: sinAvisos,
    });

    expect(procesados).toHaveLength(0);
    expect(res.dead).toBe(1);
    const row = await prisma.inboundEvent.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.status).toBe('dead');
  });

  it('respeta el límite por ciclo', async () => {
    for (let i = 0; i < 4; i++) await recordInboundEvent(prisma, event());

    const res = await processInboundQueue(prisma, {
      workerId: 'cron',
      limit: 3,
      process: async () => {},
      onDead: sinAvisos,
    });

    expect(res.processed).toBe(3);
    expect(await prisma.inboundEvent.count({ where: { status: 'pending' } })).toBe(1);
  });

  it('dos ciclos simultáneos no procesan el mismo evento dos veces', async () => {
    for (let i = 0; i < 6; i++) await recordInboundEvent(prisma, event());
    const vistos: string[] = [];
    const trabajo = async (e: { id: string }) => {
      vistos.push(e.id);
      await new Promise((r) => setTimeout(r, 5));
    };

    await Promise.all([
      processInboundQueue(prisma, { workerId: 'c1', process: trabajo, onDead: sinAvisos }),
      processInboundQueue(prisma, { workerId: 'c2', process: trabajo, onDead: sinAvisos }),
    ]);

    expect(vistos).toHaveLength(6);
    expect(new Set(vistos).size).toBe(6);
  });

  it('el aviso de muerte lleva la clínica del evento, no otra', async () => {
    await recordInboundEvent(prisma, event({
      shopId: shopB, providerAccountId: 'phone_number_id_B', payload: undefined,
    }));
    const avisos: string[] = [];

    await processInboundQueue(prisma, {
      workerId: 'cron',
      process: async () => {},
      onDead: async (d) => { avisos.push(d.shopId); },
    });

    expect(avisos).toEqual([shopB]);
  });
});
