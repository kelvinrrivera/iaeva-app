/**
 * T15 / MSG-03 — Despachador de la outbox.
 *
 * Hasta ahora la cola se llenaba y nadie la vaciaba. Estas pruebas cubren el consumidor, y
 * en particular las dos reglas que hacen que sea seguro:
 *
 *  1. **El permiso se revalida justo antes de enviar.** Una baja mientras el mensaje espera
 *     en cola tiene que impedir la salida; comprobarlo al encolar autorizaría un envío con
 *     un permiso que ya no existe.
 *
 *  2. **HTTP 200 no es entrega.** Un estado incierto se marca `unknown` y **no** se
 *     reintenta: reintentar podría mandar el mismo mensaje dos veces a un paciente.
 *
 * El transporte se inyecta: ninguna prueba toca un proveedor real.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';
import { enqueueMessage } from '@/lib/messaging/outbox';
import { dispatchOutbox, type Transport } from '@/lib/messaging/dispatcher';
import { recordConsent, revokeConsent } from '@/lib/privacy/consent';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let clientA: string;

const TEL_A = '+18095557001';

/** Transporte que siempre acepta. */
const transporteOk: Transport = async () => ({ kind: 'sent', providerMessageId: 'wamid.X' });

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
  clientA = (await prisma.client.create({
    data: { shopId: shopA, name: 'Paciente A', phoneNumber: TEL_A },
  })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.outboxMessage.deleteMany({});
  await prisma.consentEvent.deleteMany({});
});

/** Encola un mensaje de servicio para el paciente A. */
async function encolar(over: Partial<{ purpose: string; recipient: string; dedupKey: string }> = {}) {
  return enqueueMessage(prisma, {
    shopId: shopA,
    channel: 'whatsapp',
    recipient: over.recipient ?? TEL_A,
    purpose: over.purpose ?? 'service',
    dedupKey: over.dedupKey ?? `k-${Math.random()}`,
    payload: { kind: 'test' },
  });
}

describe('T15 — el despachador vacía la cola', () => {
  it('envía un mensaje pendiente', async () => {
    await encolar();

    const r = await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });

    expect(r.claimed).toBe(1);
    expect(r.sent).toBe(1);
    const row = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    expect(row.status).toBe('sent');
    expect(row.providerMessageId).toBe('wamid.X');
  });

  it('una cola vacía no hace nada', async () => {
    const r = await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });
    expect(r).toEqual({ claimed: 0, sent: 0, failed: 0, unknown: 0, blocked: 0 });
  });

  it('respeta el límite por ciclo', async () => {
    for (let i = 0; i < 5; i++) await encolar({ dedupKey: `lim-${i}` });

    const r = await dispatchOutbox(prisma, {
      workerId: 'w1', transport: transporteOk, limit: 2,
    });

    expect(r.sent).toBe(2);
    expect(await prisma.outboxMessage.count({ where: { status: 'pending' } })).toBe(3);
  });

  it('dos workers no envían el mismo mensaje', async () => {
    await encolar({ dedupKey: 'unico' });

    const envios = vi.fn(transporteOk);
    const [a, b] = await Promise.all([
      dispatchOutbox(prisma, { workerId: 'w1', transport: envios }),
      dispatchOutbox(prisma, { workerId: 'w2', transport: envios }),
    ]);

    expect(a.sent + b.sent).toBe(1);
    expect(envios).toHaveBeenCalledTimes(1);
  });

  it('no toca mensajes de otra clínica', async () => {
    await enqueueMessage(prisma, {
      shopId: shopB, channel: 'whatsapp', recipient: '+18095559999',
      purpose: 'service', dedupKey: 'de-b', payload: {},
    });

    const r = await dispatchOutbox(prisma, {
      workerId: 'w1', transport: transporteOk, shopId: shopA,
    });

    expect(r.claimed).toBe(0);
    const row = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopB } });
    expect(row.status).toBe('pending');
  });
});

describe('MSG-03 — el permiso se revalida antes de enviar', () => {
  it('una baja mientras el mensaje espera impide la salida', async () => {
    // Éste es el caso que el plan exige: el mensaje se encoló con permiso y se revoca
    // antes de que salga.
    await recordConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp',
      granted: true, noticeVersion: 'v1',
    });
    await encolar({ purpose: 'marketing' });

    await revokeConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp',
    });

    const envios = vi.fn(transporteOk);
    const r = await dispatchOutbox(prisma, { workerId: 'w1', transport: envios });

    expect(r.blocked).toBe(1);
    expect(r.sent).toBe(0);
    // El transporte ni se llama: no se envía y luego se lamenta.
    expect(envios).not.toHaveBeenCalled();
  });

  it('un bloqueo no se reintenta en el siguiente ciclo', async () => {
    // Reintentar cinco veces un mensaje sin permiso no lo arreglaría: el permiso seguiría
    // retirado, y la cola se llenaría de trabajo que nunca puede salir.
    await encolar({ purpose: 'marketing' });
    await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });

    const segundo = await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });
    expect(segundo.claimed).toBe(0);

    const row = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    expect(row.status).toBe('blocked');
  });

  it('el motivo del bloqueo queda registrado', async () => {
    // Para poder responder «¿por qué no le llegó?» con algo mejor que «falló».
    await encolar({ purpose: 'marketing' });
    await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });

    const row = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    expect(row.lastError).toContain('blocked:');
  });

  it('las finalidades de servicio no exigen consentimiento previo', async () => {
    // Un recordatorio de cita es la ejecución de lo que el paciente pidió.
    await encolar({ purpose: 'service' });
    const r = await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });
    expect(r.sent).toBe(1);
  });

  it('una finalidad desconocida no se envía', async () => {
    // Falla cerrado: un valor que nadie reconoce no se interpreta como permitido.
    await encolar({ purpose: 'inventada' });
    const r = await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });
    expect(r.blocked).toBe(1);
    expect(r.sent).toBe(0);
  });

  it('un destinatario que no es paciente del tenant no recibe nada', async () => {
    // Un número que no corresponde a nadie es un dato que nadie ha verificado; mandarle un
    // mensaje de salud sería peor que no mandarlo.
    await encolar({ recipient: '+18095550000' });
    const r = await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });

    expect(r.blocked).toBe(1);
    const row = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    expect(row.lastError).toContain('unknown_recipient');
  });

  it('el entrenamiento está deshabilitado globalmente', async () => {
    await encolar({ purpose: 'training' });
    const r = await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });
    expect(r.blocked).toBe(1);
  });
});

describe('T15 — HTTP 200 no es entrega', () => {
  it('un envío correcto queda en `sent`, no en `delivered`', async () => {
    await encolar();
    await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });

    const row = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    // La entrega real la confirma el webhook de estado, no este worker.
    expect(row.status).toBe('sent');
    expect(row.status).not.toBe('delivered');
  });

  it('un estado incierto se marca `unknown` y no se reintenta', async () => {
    await encolar();

    const incierto: Transport = async () => ({ kind: 'unknown', error: 'timeout tras enviar' });
    const r = await dispatchOutbox(prisma, { workerId: 'w1', transport: incierto });

    expect(r.unknown).toBe(1);
    const row = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    expect(row.status).toBe('unknown');

    // El siguiente ciclo NO lo recoge: reintentar podría duplicar el mensaje.
    const segundo = await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });
    expect(segundo.claimed).toBe(0);
  });

  it('una excepción del transporte también es incierta, no un fallo', async () => {
    // Una excepción no dice si el mensaje salió. Tratarla como reintentable duplicaría.
    await encolar();

    const explota: Transport = async () => { throw new Error('socket cerrado'); };
    const r = await dispatchOutbox(prisma, { workerId: 'w1', transport: explota });

    expect(r.unknown).toBe(1);
    const row = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    expect(row.status).toBe('unknown');
  });

  it('un fallo reintentable vuelve a la cola', async () => {
    await encolar();

    const falla: Transport = async () => ({
      kind: 'failed', error: 'proveedor caído', retryable: true,
    });
    const r = await dispatchOutbox(prisma, { workerId: 'w1', transport: falla });

    expect(r.failed).toBe(1);
    const row = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    expect(row.status).toBe('pending');
    expect(row.nextAttemptAt).not.toBeNull();
  });

  it('un fallo definitivo no vuelve a la cola', async () => {
    // Una plantilla rechazada no mejora reintentando.
    await encolar();

    const rechazo: Transport = async () => ({
      kind: 'failed', error: 'plantilla rechazada', retryable: false,
    });
    await dispatchOutbox(prisma, { workerId: 'w1', transport: rechazo });

    const row = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    expect(row.status).toBe('blocked');

    const segundo = await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });
    expect(segundo.claimed).toBe(0);
  });
});

describe('T15 — idempotencia de la cola', () => {
  it('dos encolados con la misma clave producen un solo envío', async () => {
    await encolar({ dedupKey: 'misma' });
    await encolar({ dedupKey: 'misma' });

    const r = await dispatchOutbox(prisma, { workerId: 'w1', transport: transporteOk });
    expect(r.sent).toBe(1);
    expect(await prisma.outboxMessage.count({ where: { shopId: shopA } })).toBe(1);
  });
});
