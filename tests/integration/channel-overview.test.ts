/**
 * Resumen del canal para la página «Estado de WhatsApp»: lo que sale de la base de datos.
 *
 * Lo que se fija:
 *  - las cifras son de los últimos 7 días, y de ESTA clínica;
 *  - los estados de entrega se cuentan por separado (entregado no es leído);
 *  - lo que espera en cola y lo que se quedó sin respuesta se ven, porque es lo que pide
 *    acción.
 *
 * Datos sintéticos. No se contacta ningún proveedor.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';
import { getChannelOverview } from '@/lib/whatsapp/channel-overview';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;
let shopA: string;
let shopB: string;

const NOW = new Date('2026-12-12T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({
    data: {
      name: 'Clínica A',
      whatsappProvider: 'META',
      whatsappPhoneNumber: '15556069529',
      metaPhoneNumberId: 'P1',
      metaBusinessAccountId: 'W1',
      whatsappEnabled: true,
      whatsappReadyAt: daysAgo(20),
    },
  })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica B' } })).id;

  // Conversación del bot: 3 mensajes del paciente y 2 respuestas en la ventana, más uno
  // de hace 10 días que no cuenta.
  const chat = (shopId: string, role: string, at: Date) =>
    prisma.chatHistory.create({
      data: { shopId, role, content: 'x', phoneNumber: '1809', createdAt: at },
    });
  await chat(shopA, 'user', daysAgo(1));
  await chat(shopA, 'user', daysAgo(2));
  await chat(shopA, 'user', daysAgo(3));
  await chat(shopA, 'assistant', daysAgo(1));
  await chat(shopA, 'assistant', daysAgo(2));
  await chat(shopA, 'user', daysAgo(10));
  await chat(shopB, 'user', daysAgo(1));

  // Entregas de los mensajes salientes de la bandeja.
  const conv = await prisma.whatsAppConversation.create({
    data: { shopId: shopA, phoneNumber: '1809', phase: 'idle', stateJson: '{}' },
  });
  const out = (status: string, at: Date) =>
    prisma.inboxMessage.create({
      data: {
        shopId: shopA, conversationId: conv.id, actorKind: 'ai', direction: 'outbound',
        body: 'x', deliveryStatus: status, createdAt: at,
        // La base exige la prueba del recibo: sin fecha no hay «entregado» ni «leído».
        ...(status === 'delivered' || status === 'read' ? { deliveredAt: at } : {}),
        ...(status === 'read' ? { readAt: at } : {}),
      } as any,
    });
  await out('delivered', daysAgo(1));
  await out('read', daysAgo(1));
  await out('read', daysAgo(2));
  await out('failed', daysAgo(2));
  await out('read', daysAgo(15));

  // Cola de salida.
  const outbox = (status: string, i: number) =>
    prisma.outboxMessage.create({
      data: {
        shopId: shopA, channel: 'whatsapp', recipient: '1809', purpose: 'reminder',
        dedupKey: `k${i}`, payload: {}, status,
      },
    });
  await outbox('pending', 1);
  await outbox('pending', 2);
  await outbox('unknown', 3);
  await outbox('sent', 4);

  // Un mensaje que se quedó sin respuesta (T15).
  await prisma.inboundEvent.create({
    data: {
      provider: 'meta', providerAccountId: 'P1', eventId: 'wamid.dead', shopId: shopA,
      status: 'dead', lastError: 'expired', createdAt: daysAgo(1),
    },
  });

  await prisma.whatsAppTemplate.createMany({
    data: [
      { shopId: shopA, name: 'a', category: 'UTILITY', bodyText: 'x', status: 'APPROVED' },
      { shopId: shopA, name: 'b', category: 'UTILITY', bodyText: 'x', status: 'APPROVED' },
      { shopId: shopA, name: 'c', category: 'UTILITY', bodyText: 'x', status: 'PENDING' },
      { shopId: shopA, name: 'd', category: 'MARKETING', bodyText: 'x', status: 'REJECTED' },
    ],
  });
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

describe('getChannelOverview', () => {
  it('describe la conexión guardada', async () => {
    const o = await getChannelOverview(prisma, shopA, NOW);
    expect(o.connection).toMatchObject({
      provider: 'META',
      phoneNumber: '15556069529',
      phoneNumberId: 'P1',
      accountId: 'W1',
      enabled: true,
      coexistence: false,
    });
    expect(o.connection.connectedSince).toEqual(daysAgo(20).toISOString());
  });

  it('cuenta la actividad de los últimos 7 días, solo de esta clínica', async () => {
    const o = await getChannelOverview(prisma, shopA, NOW);
    expect(o.activity.received).toBe(3);
    expect(o.activity.replied).toBe(2);
    expect(o.activity.lastReceivedAt).toEqual(daysAgo(1).toISOString());
    expect(o.activity.lastRepliedAt).toEqual(daysAgo(1).toISOString());
  });

  it('separa entregados, leídos y fallidos', async () => {
    const o = await getChannelOverview(prisma, shopA, NOW);
    // «Leído» implica entregado: los dos leídos cuentan también como entregados.
    expect(o.delivery).toEqual({ sent: 4, delivered: 3, read: 2, failed: 1 });
  });

  it('muestra lo que espera en cola y lo que quedó sin respuesta', async () => {
    const o = await getChannelOverview(prisma, shopA, NOW);
    expect(o.queue).toEqual({ pending: 2, uncertain: 1, failed: 0 });
    expect(o.activity.unanswered).toBe(1);
  });

  it('agrupa las plantillas por estado', async () => {
    const o = await getChannelOverview(prisma, shopA, NOW);
    expect(o.templates).toEqual({ approved: 2, pending: 1, rejected: 1, other: 0 });
  });

  it('una clínica sin nada da ceros, no errores', async () => {
    const o = await getChannelOverview(prisma, shopB, NOW);
    expect(o.connection.phoneNumber).toBeNull();
    expect(o.activity.received).toBe(1);
    expect(o.delivery).toEqual({ sent: 0, delivered: 0, read: 0, failed: 0 });
    expect(o.templates).toEqual({ approved: 0, pending: 0, rejected: 0, other: 0 });
  });
});
