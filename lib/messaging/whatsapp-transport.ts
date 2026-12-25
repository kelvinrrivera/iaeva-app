/**
 * Transporte de WhatsApp para la outbox. Lo usan el cron y la bandeja, que envía en el
 * momento lo que escribe una persona.
 */
import { prisma } from '@/lib/db';
import { createCase } from '@/lib/cases/service';
import { MediaSendError, sendWhatsAppMedia, type OutboundMedia } from '@/lib/whatsapp/media-send';
import { sendWhatsAppMessage, sendTemplateByPurpose } from '@/lib/whatsapp/sender';
import { decideSendMode } from '@/lib/whatsapp/session-window';
import { inboxMessageIdOf, type Transport } from './dispatcher';

/**
 * Transporte real: WhatsApp oficial.
 *
 * Distingue los tres desenlaces con cuidado, porque el intermedio es el que importa:
 *
 *  - **enviado**: el proveedor aceptó y devolvió un identificador;
 *  - **fallo**: el proveedor rechazó con un motivo claro;
 *  - **incierto**: la petición salió y no se supo el resultado. Reintentar podría mandar
 *    el mismo mensaje dos veces a un paciente, así que se marca `unknown` y lo mira una
 *    persona.
 */
export const whatsappTransport: Transport = async (message) => {
  const payload = message.payload as Record<string, unknown> | null;
  const text = typeof payload?.text === 'string' ? payload.text : null;

  // ── T16: ¿texto libre o plantilla? ──────────────────────────────────────────
  //
  // Meta solo admite texto libre dentro de las 24 h siguientes al último mensaje del
  // paciente. Un seguimiento encolado hace 48 h cae fuera por definición, así que
  // enviarlo como texto libre sería un rechazo seguro — o una infracción de política.
  //
  // Lo que escribe una persona en la bandeja se mira en la bandeja: cuando atiende ella, el
  // historial del asistente no recoge lo que contesta el paciente.
  const inboxMessageId = inboxMessageIdOf(message);
  const ultimoEntrante = inboxMessageId
    ? await prisma.inboxMessage.findFirst({
        where: {
          shopId: message.shopId,
          direction: 'inbound',
          conversationId: (await prisma.inboxMessage.findFirst({
            where: { id: inboxMessageId, shopId: message.shopId }, select: { conversationId: true },
          }))?.conversationId ?? '',
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      })
    : await prisma.chatHistory.findFirst({
        where: {
          shopId: message.shopId,
          phoneNumber: message.recipient,
          role: 'user',
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });

  const plantillas = await prisma.whatsAppTemplate.findMany({
    where: { shopId: message.shopId },
    select: {
      name: true, language: true, status: true, purpose: true, category: true,
    },
  });

  const shop = await prisma.shop.findUnique({
    where: { id: message.shopId },
    select: { language: true },
  });

  const templateKey = typeof payload?.templateKey === 'string' ? payload.templateKey : null;

  const decision = decideSendMode(
    { now: new Date(), lastInboundAt: ultimoEntrante?.createdAt ?? null },
    { purpose: templateKey ?? message.purpose, language: shop?.language ?? 'es' },
    plantillas,
  );

  if (decision.mode === 'blocked') {
    // Quien escribió desde la bandeja ve el motivo en el propio mensaje: no hace falta caso.
    if (inboxMessageId) return { kind: 'failed', error: decision.detail, retryable: false };

    // «Bloquear **y alertar**» (T16). Registrar el motivo no basta: un bloqueo silencioso
    // deja al paciente sin respuesta y a la clínica sin saber por qué, y desde fuera se
    // parece demasiado a que el sistema funciona.
    //
    // Se abre un caso administrativo para que aparezca en la bandeja de pendientes (T36),
    // que es donde alguien lo va a ver.
    //
    // Antes se comprueba si ya hay uno abierto por el mismo motivo: un problema de
    // configuración afecta a todos los mensajes de esa finalidad a la vez, y un caso por
    // mensaje convertiría la bandeja en ruido — que es como se deja de mirar una bandeja.
    const yaAvisado = await prisma.administrativeCase.count({
      where: {
        shopId: message.shopId,
        reasonCode: decision.reason,
        status: { in: ['open', 'claimed'] },
      },
    });

    if (yaAvisado === 0) {
      await createCase(
        prisma,
        { shopId: message.shopId, actorId: 'system:dispatch-outbox' },
        {
          type: 'admin_question',
          reasonCode: decision.reason,
          nextAction:
            `No se pudo contactar fuera de la ventana de 24 h: ${decision.detail} ` +
            'Revisar las plantillas aprobadas en Ajustes → WhatsApp.',
        },
      ).catch((e) => {
        // Un fallo al abrir el caso no debe enmascarar el bloqueo, que es lo importante.
        console.error('[dispatch-outbox] no se pudo abrir el caso de alerta:', e);
      });
    }

    return { kind: 'failed', error: `${decision.reason}: ${decision.detail}`, retryable: false };
  }

  if (decision.mode === 'template') {
    try {
      const result = await sendTemplateByPurpose({
        shopId: message.shopId,
        to: message.recipient,
        purpose: templateKey ?? message.purpose,
        variables: (payload?.variables as Record<string, string>) ?? {},
        // Fuera de ventana no hay fallback: si la plantilla falla, no se envía nada.
        fallbackText: '',
        strictTemplate: true,
      });

      return result?.success
        ? { kind: 'sent', providerMessageId: result.messageId }
        : { kind: 'failed', error: result?.error ?? 'plantilla rechazada', retryable: true };
    } catch (error) {
      return {
        kind: 'unknown',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  // ── Dentro de ventana: archivo o nota de voz ────────────────────────────────
  if (payload?.media) {
    try {
      const result = await sendWhatsAppMedia(message.shopId, message.recipient, payload.media as OutboundMedia);
      return result.success
        ? { kind: 'sent', providerMessageId: result.messageId }
        : { kind: 'failed', error: result.error ?? 'el proveedor rechazó el envío', retryable: false };
    } catch (error) {
      // Sin credenciales no llegó a salir nada: es un fallo cierto.
      if (error instanceof MediaSendError) return { kind: 'failed', error: error.message, retryable: false };
      return { kind: 'unknown', error: error instanceof Error ? error.message : String(error) };
    }
  }

  // ── Dentro de ventana: texto libre ──────────────────────────────────────────
  if (!text) {
    // Un mensaje sin cuerpo no se arregla reintentando: falta el dato de origen.
    return { kind: 'failed', error: 'payload sin texto', retryable: false };
  }

  try {
    const result = await sendWhatsAppMessage({
      to: message.recipient,
      message: text,
      shopId: message.shopId,
    });

    if (result?.success) {
      return { kind: 'sent', providerMessageId: result.messageId };
    }

    // El proveedor respondió que no. Un rechazo con motivo es informativo; se reintenta
    // porque la mayoría de rechazos de Meta son transitorios (límites, ventana de 24h).
    return {
      kind: 'failed',
      error: result?.error ?? 'el proveedor rechazó el envío',
      retryable: true,
    };
  } catch (error) {
    // No se sabe si salió. Ver la nota de cabecera.
    return {
      kind: 'unknown',
      error: error instanceof Error ? error.message : String(error),
    };
  }
};
