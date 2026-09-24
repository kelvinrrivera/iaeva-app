/**
 * Cron: vaciado de la outbox (T15).
 *
 *   GET /api/cron/dispatch-outbox
 *
 * Los mensajes se encolaban y nadie los consumía. Este endpoint es la llave de contacto:
 * reclama lo pendiente, revalida el permiso justo antes de enviar y delega en el
 * transporte.
 *
 * Cada 5 minutos. Más frecuente no aporta —el encolado no es en tiempo real— y menos
 * retrasa recordatorios que dependen de la hora.
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/db';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { dispatchOutbox, type Transport } from '@/lib/messaging/dispatcher';
import { sendWhatsAppMessage, sendTemplateByPurpose } from '@/lib/whatsapp/sender';
import { decideSendMode } from '@/lib/whatsapp/session-window';
import { createCase } from '@/lib/cases/service';

function verifyCronSecret(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[dispatch-outbox] CRON_SECRET no está configurado');
    return false;
  }
  const authHeader = request.headers.get('authorization');
  if (!authHeader) return false;
  const expected = `Bearer ${cronSecret}`;
  if (authHeader.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected));
}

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
const whatsappTransport: Transport = async (message) => {
  const payload = message.payload as Record<string, unknown> | null;
  const text = typeof payload?.text === 'string' ? payload.text : null;

  // ── T16: ¿texto libre o plantilla? ──────────────────────────────────────────
  //
  // Meta solo admite texto libre dentro de las 24 h siguientes al último mensaje del
  // paciente. Un seguimiento encolado hace 48 h cae fuera por definición, así que
  // enviarlo como texto libre sería un rechazo seguro — o una infracción de política.
  const ultimoEntrante = await prisma.chatHistory.findFirst({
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

export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const runId = await startCronRun('dispatch-outbox');

  try {
    const result = await dispatchOutbox(prisma, {
      workerId: `cron-${process.pid}-${Date.now()}`,
      limit: 50,
      transport: whatsappTransport,
    });

    // Un ciclo que envía diez y falla en dos no es un éxito. `itemsErrors` lo refleja para
    // que el monitor de T29 pueda marcarlo como degradado en vez de verde.
    const errores = result.failed + result.unknown;

    await finishCronRun(runId, {
      status: errores > 0 ? 'partial' : 'success',
      itemsSent: result.sent,
      itemsErrors: errores,
      // Los bloqueados no son errores: son decisiones de política que se aplicaron bien.
      itemsDeferred: result.blocked,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    await finishCronRun(runId, {
      status: 'failed', itemsSent: 0, itemsErrors: 1, errorMessage: mensaje,
    });

    // DEF-015: un cron que falla debe fallar de forma visible, no devolver 200.
    console.error('[dispatch-outbox] fallo:', mensaje);
    return NextResponse.json({ ok: false, error: mensaje }, { status: 500 });
  }
}
