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
import { dispatchOutbox } from '@/lib/messaging/dispatcher';
import { whatsappTransport } from '@/lib/messaging/whatsapp-transport';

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
