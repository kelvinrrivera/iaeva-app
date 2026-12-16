/**
 * Cron: avisos de revisión periódica («ya te toca volver»).
 *
 *   GET /api/cron/recall
 *
 * Cada hora; cada clínica solo envía entre las 10:00 y las 12:59 de su zona. Ver
 * lib/recall/engine.ts.
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/db';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { runRecallCycle } from '@/lib/recall/engine';

export const maxDuration = 60;

function verifyCronSecret(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[recall] CRON_SECRET no está configurado');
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

  const runId = await startCronRun('recall');
  try {
    const result = await runRecallCycle(prisma as never, new Date());
    const errors = result.errors;
    await finishCronRun(runId, {
      status: errors > 0 ? 'partial' : 'success',
      itemsSent: result.sent,
      itemsErrors: errors,
      details: { ...result },
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    await finishCronRun(runId, { status: 'failed', itemsErrors: 1, errorMessage: mensaje });
    return NextResponse.json({ ok: false, error: 'recall_failed' }, { status: 500 });
  }
}
