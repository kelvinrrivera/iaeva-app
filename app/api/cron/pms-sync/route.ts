/**
 * Cron: iguala la agenda con el programa de cada clínica conectada (Dentalink, Medilink).
 *
 *   GET /api/cron/pms-sync
 *
 * Cada 5 minutos: es lo máximo que tarda en verse aquí una cita apuntada allí. Al reservar,
 * además, se mira su agenda en ese momento. Ver lib/pms/sync.ts.
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { prisma } from '@/lib/db';
import { runPmsCycle } from '@/lib/pms/sync';

export const maxDuration = 60;

function verifyCronSecret(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[pms-sync] CRON_SECRET no está configurado');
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

  const runId = await startCronRun('pms-sync');
  try {
    const result = await runPmsCycle(prisma);
    const errors = result.errors;
    await finishCronRun(runId, {
      status: errors > 0 ? 'partial' : 'success',
      itemsSent: result.synced,
      itemsErrors: errors,
      itemsDeferred: result.deferred,
      details: { ...result },
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    await finishCronRun(runId, { status: 'failed', itemsErrors: 1, errorMessage: mensaje });
    return NextResponse.json({ ok: false, error: 'pms_sync_failed' }, { status: 500 });
  }
}
