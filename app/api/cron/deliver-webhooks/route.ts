/**
 * Cron: entrega de webhooks de la API pública.
 *
 *   GET /api/cron/deliver-webhooks
 *
 * Cada minuto desde pg_cron. Los avisos los encolan triggers de la base en la misma
 * transacción que el cambio; aquí solo se envían y se reprograman los fallos.
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { deliverDueWebhooks } from '@/lib/public-api/webhooks';

export const maxDuration = 60;

function verifyCronSecret(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return false;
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
  const runId = await startCronRun('deliver-webhooks');
  try {
    const result = await deliverDueWebhooks({ budgetMs: 45_000 });
    await finishCronRun(runId, {
      status: result.failed > 0 ? 'partial' : 'success',
      itemsSent: result.delivered,
      itemsErrors: result.failed,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    await finishCronRun(runId, { status: 'failed', itemsSent: 0, itemsErrors: 1, errorMessage: mensaje });
    console.error('[deliver-webhooks] fallo:', mensaje);
    return NextResponse.json({ ok: false, error: mensaje }, { status: 500 });
  }
}
