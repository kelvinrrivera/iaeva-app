/**
 * Cron: llenado de huecos.
 *
 *   GET /api/cron/gap-fill
 *
 * Caduca las ofertas de hueco vencidas y da el siguiente paso con cada hueco abierto:
 * si nadie respondió a tiempo, se ofrece al siguiente de la lista de espera o de la cola
 * de adelanto. Las liberaciones nuevas ya disparan la primera oferta en el momento; este
 * ciclo solo empuja la cadena cuando una oferta caduca.
 *
 * Cada 5 minutos: una oferta dura entre 10 y 30 minutos, así que más espacio entre
 * ciclos dejaría el hueco parado mientras se acerca su hora.
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/db';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { runGapFillCycle } from '@/lib/gapfill/engine';

export const maxDuration = 60;

function verifyCronSecret(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[gap-fill] CRON_SECRET no está configurado');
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

  const runId = await startCronRun('gap-fill');
  try {
    const result = await runGapFillCycle(prisma as never, new Date());
    const errors = result.outcomes.error ?? 0;
    await finishCronRun(runId, {
      status: errors > 0 ? 'partial' : 'success',
      itemsSent: result.outcomes.offered ?? 0,
      itemsErrors: errors,
      details: { ...result },
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    await finishCronRun(runId, { status: 'failed', itemsErrors: 1, errorMessage: mensaje });
    return NextResponse.json({ ok: false, error: 'gap_fill_failed' }, { status: 500 });
  }
}
