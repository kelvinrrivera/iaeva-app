/**
 * Resumen del canal de WhatsApp de una clínica, a partir de la base de datos.
 *
 * Es la mitad de la página «Estado de WhatsApp» que no depende de Meta: qué número hay
 * conectado, cuánto se ha hablado esta semana, cómo llegan los mensajes, qué espera en
 * cola y qué se quedó sin respuesta. Se calcula en cada carga porque es barato y no
 * consume cuota externa.
 *
 * Todo filtra por `shopId`: es una página de clínica, y una cifra de otra clínica aquí
 * sería una fuga de datos.
 */

import type { PrismaClient } from '@prisma/client';

const WINDOW_DAYS = 7;

export interface ChannelOverview {
  windowDays: number;
  connection: {
    provider: string;
    phoneNumber: string | null;
    phoneNumberId: string | null;
    accountId: string | null;
    enabled: boolean;
    coexistence: boolean;
    connectedSince: string | null;
  };
  activity: {
    /** Mensajes de pacientes. */
    received: number;
    /** Respuestas del asistente. */
    replied: number;
    /** Mensajes que nadie respondió (caducados o agotados, T15). */
    unanswered: number;
    lastReceivedAt: string | null;
    lastRepliedAt: string | null;
  };
  /** Estado de entrega de los mensajes salientes de la bandeja. */
  delivery: { sent: number; delivered: number; read: number; failed: number };
  /** Cola de envíos programados (recordatorios, seguimientos). */
  queue: { pending: number; uncertain: number; failed: number };
  templates: { approved: number; pending: number; rejected: number; other: number };
}

export async function getChannelOverview(
  prisma: PrismaClient,
  shopId: string,
  now: Date = new Date(),
): Promise<ChannelOverview> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);

  const [shop, received, replied, lastReceived, lastReplied, unanswered, deliveries, queue, templates] =
    await Promise.all([
      prisma.shop.findUnique({
        where: { id: shopId },
        select: {
          whatsappProvider: true, whatsappPhoneNumber: true, metaPhoneNumberId: true,
          metaBusinessAccountId: true, whatsappEnabled: true, coexistenceMode: true,
          whatsappReadyAt: true,
        },
      }),
      prisma.chatHistory.count({ where: { shopId, role: 'user', createdAt: { gte: since } } }),
      prisma.chatHistory.count({ where: { shopId, role: 'assistant', createdAt: { gte: since } } }),
      prisma.chatHistory.findFirst({
        where: { shopId, role: 'user' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true },
      }),
      prisma.chatHistory.findFirst({
        where: { shopId, role: 'assistant' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true },
      }),
      prisma.inboundEvent.count({ where: { shopId, status: 'dead', createdAt: { gte: since } } }),
      prisma.inboxMessage.groupBy({
        by: ['deliveryStatus'],
        where: { shopId, direction: 'outbound', createdAt: { gte: since } },
        _count: { _all: true },
      }),
      prisma.outboxMessage.groupBy({
        by: ['status'],
        where: { shopId, status: { in: ['pending', 'leased', 'unknown', 'failed', 'dead'] } },
        _count: { _all: true },
      }),
      prisma.whatsAppTemplate.groupBy({
        by: ['status'],
        where: { shopId },
        _count: { _all: true },
      }),
    ]);

  const count = (rows: Array<{ _count: { _all: number } } & Record<string, unknown>>, key: string, values: string[]) =>
    rows.filter((r) => values.includes(r[key] as string)).reduce((n, r) => n + r._count._all, 0);

  const read = count(deliveries as any, 'deliveryStatus', ['read']);
  const delivered = count(deliveries as any, 'deliveryStatus', ['delivered']) + read;
  const failed = count(deliveries as any, 'deliveryStatus', ['failed']);
  const sent = (deliveries as any[]).reduce((n, r) => n + r._count._all, 0);

  const approved = count(templates as any, 'status', ['APPROVED']);
  const pendingT = count(templates as any, 'status', ['PENDING', 'DRAFT']);
  const rejected = count(templates as any, 'status', ['REJECTED']);
  const totalT = (templates as any[]).reduce((n, r) => n + r._count._all, 0);

  return {
    windowDays: WINDOW_DAYS,
    connection: {
      provider: shop?.whatsappProvider ?? 'TWILIO',
      phoneNumber: shop?.whatsappPhoneNumber ?? null,
      phoneNumberId: shop?.metaPhoneNumberId ?? null,
      accountId: shop?.metaBusinessAccountId ?? null,
      enabled: shop?.whatsappEnabled ?? false,
      coexistence: shop?.coexistenceMode ?? false,
      connectedSince: shop?.whatsappReadyAt?.toISOString() ?? null,
    },
    activity: {
      received,
      replied,
      unanswered,
      lastReceivedAt: lastReceived?.createdAt.toISOString() ?? null,
      lastRepliedAt: lastReplied?.createdAt.toISOString() ?? null,
    },
    delivery: { sent, delivered, read, failed },
    queue: {
      pending: count(queue as any, 'status', ['pending', 'leased']),
      // `unknown`: salió hacia Meta y no se supo si llegó. No se reenvía solo (T15).
      uncertain: count(queue as any, 'status', ['unknown']),
      failed: count(queue as any, 'status', ['failed', 'dead']),
    },
    templates: { approved, pending: pendingT, rejected, other: totalT - approved - pendingT - rejected },
  };
}
