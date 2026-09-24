/**
 * Entrada de mensajes a la bandeja (T45).
 *
 * Un solo sitio por el que entran los mensajes del paciente y las respuestas de la IA, para
 * que no haya dos formas de escribir en `InboxMessage` con reglas distintas — que es
 * exactamente cómo aparecen los mensajes sin autor o con recibos inventados.
 *
 * **Idempotente por `providerMessageId`.** Meta reenvía webhooks cuando la respuesta tarda;
 * sin esto, un reenvío deja el mismo mensaje dos veces en la conversación y recepción cree
 * que el paciente insistió.
 */

import type { PrismaClient } from '@prisma/client';
import { publishInboxEvent } from './publish';

export interface InboundInput {
  shopId: string;
  conversationId: string;
  providerMessageId: string | null;
  body: string | null;
  mediaRef?: string | null;
  mediaType?: string | null;
}

/**
 * Registra un mensaje del paciente.
 *
 * Devuelve `null` si ya estaba: no es un error, es el reenvío haciendo su trabajo.
 */
export async function recordInboundMessage(
  prisma: PrismaClient,
  input: InboundInput,
  now: Date = new Date(),
): Promise<{ id: string } | null> {
  if (input.providerMessageId) {
    const ya = await prisma.inboxMessage.findFirst({
      where: { shopId: input.shopId, providerMessageId: input.providerMessageId },
      select: { id: true },
    });
    if (ya) return null;
  }

  try {
    const m = await prisma.inboxMessage.create({
      data: {
        shopId: input.shopId,
        conversationId: input.conversationId,
        actorKind: 'patient',
        direction: 'inbound',
        providerMessageId: input.providerMessageId,
        body: input.body,
        mediaRef: input.mediaRef ?? null,
        mediaType: input.mediaType ?? null,
        // Un entrante no tiene estado de entrega: ya llegó. Ponerle `sent` sugeriría
        // que estamos esperando un recibo que nunca va a venir.
        deliveryStatus: null,
        updatedAt: now,
      },
      select: { id: true, createdAt: true },
    });

    // Después del commit. Ver `lib/inbox/publish.ts`.
    await publishInboxEvent({
      kind: 'message.created',
      shopId: input.shopId,
      conversationId: input.conversationId,
      messageId: m.id,
      occurredAt: m.createdAt,
      id: m.id,
    });

    return { id: m.id };
  } catch {
    // Carrera: dos entregas del mismo webhook a la vez. El índice único ganó.
    return null;
  }
}

export interface AiReplyInput {
  shopId: string;
  conversationId: string;
  body: string;
  providerMessageId?: string | null;
}

/**
 * Registra una respuesta de la IA.
 *
 * `actorKind: 'ai'` y no `staff`: en la bandeja tiene que verse de un vistazo qué escribió
 * el asistente y qué escribió una persona. Confundirlos lleva a repetir lo ya dicho o a
 * contradecirlo delante del paciente.
 */
export async function recordAiReply(
  prisma: PrismaClient,
  input: AiReplyInput,
  now: Date = new Date(),
): Promise<{ id: string } | null> {
  try {
    const m = await prisma.inboxMessage.create({
      data: {
        shopId: input.shopId,
        conversationId: input.conversationId,
        actorKind: 'ai',
        direction: 'outbound',
        body: input.body,
        providerMessageId: input.providerMessageId ?? null,
        // `sent` es lo que sabemos. Entregado y leído los fija el recibo de Meta.
        deliveryStatus: 'sent',
        sentAt: now,
        updatedAt: now,
      },
      select: { id: true, createdAt: true },
    });

    await publishInboxEvent({
      kind: 'message.created',
      shopId: input.shopId,
      conversationId: input.conversationId,
      messageId: m.id,
      occurredAt: m.createdAt,
      id: m.id,
    });

    return { id: m.id };
  } catch {
    return null;
  }
}
