/**
 * Cron: recuperación de mensajes entrantes (T15).
 *
 *   GET /api/cron/process-inbox
 *
 * El webhook procesa cada mensaje en su propia petición. Esto recoge lo que se quedó a
 * medias: la función murió (timeout del modelo, despliegue) o falló con intentos
 * restantes. Antes ese mensaje se perdía sin que nadie lo supiera — el reintento de Meta
 * se descartaba por duplicado.
 *
 * Lo que no se puede responder (viejo, sin contenido o con los intentos agotados) abre un
 * caso en la bandeja de pendientes de la clínica: un paciente sin respuesta tiene que
 * verlo una persona.
 *
 * Cada 5 minutos. El lease del webhook dura 2, así que un mensaje colgado se recupera en
 * 2–7 minutos, dentro de los 30 en que todavía tiene sentido responderlo.
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/db';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { processInboundQueue, type DeadEvent } from '@/lib/messaging/inbox';
import { processInboundMessage } from '@/lib/whatsapp/inbound-processor';
import { createCase } from '@/lib/cases/service';

/** Los eventos se procesan en serie; se deja margen antes del límite de la función. */
export const maxDuration = 300;
const BUDGET_MS = 200_000;

function verifyCronSecret(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[process-inbox] CRON_SECRET no está configurado');
    return false;
  }
  const authHeader = request.headers.get('authorization');
  if (!authHeader) return false;
  const expected = `Bearer ${cronSecret}`;
  if (authHeader.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected));
}

const MOTIVO: Record<DeadEvent['reason'], string> = {
  expired: 'llevaba más de 30 minutos sin procesarse',
  exhausted: 'falló en todos los reintentos',
  no_payload: 'no se guardó su contenido',
};

/**
 * Abre un caso para que recepción vea que un paciente se quedó sin respuesta.
 *
 * Uno por clínica mientras siga abierto, como en la outbox: si el proveedor de IA cae, se
 * pierden muchos mensajes a la vez por la misma causa, y un caso por mensaje convertiría
 * la bandeja en ruido. El caso apunta a la bandeja de conversaciones, donde están todos.
 */
async function avisarMensajeSinRespuesta(event: DeadEvent): Promise<void> {
  const reasonCode = 'inbound_unanswered';
  const abiertos = await prisma.administrativeCase.count({
    where: { shopId: event.shopId, reasonCode, status: { in: ['open', 'claimed'] } },
  });
  if (abiertos > 0) return;

  await createCase(
    prisma,
    { shopId: event.shopId, actorId: 'system:process-inbox' },
    {
      type: 'admin_question',
      reasonCode,
      nextAction:
        `Hay al menos un mensaje de paciente que el asistente no respondió: ${MOTIVO[event.reason]}. ` +
        'Revisar la bandeja de conversaciones y contestar a mano.',
    },
  );
}

export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const runId = await startCronRun('process-inbox');

  try {
    const result = await processInboundQueue(prisma, {
      workerId: `cron-${process.pid}-${Date.now()}`,
      limit: 25,
      deadline: new Date(Date.now() + BUDGET_MS),
      process: async (event) => {
        const outcome = await processInboundMessage(event.payload, event.shopId, {
          recovered: true,
        });
        console.info('[process-inbox] recuperado', { id: event.id, outcome });
      },
      onDead: avisarMensajeSinRespuesta,
    });

    // Un mensaje que muere es un paciente sin respuesta: el ciclo no es un éxito aunque
    // no haya lanzado nada.
    const errores = result.failed + result.dead + result.expired;

    await finishCronRun(runId, {
      status: errores > 0 ? 'partial' : 'success',
      itemsSent: result.processed,
      itemsErrors: errores,
      details: { ...result },
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    await finishCronRun(runId, {
      status: 'failed', itemsSent: 0, itemsErrors: 1, errorMessage: mensaje,
    });
    // DEF-015: un cron que falla debe fallar de forma visible, no devolver 200.
    console.error('[process-inbox] fallo:', mensaje);
    return NextResponse.json({ ok: false, error: mensaje }, { status: 500 });
  }
}
