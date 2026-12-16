/**
 * Cron: emails de activación de la prueba (D-18). Cada hora.
 *
 *   GET /api/cron/trial-activation
 */

import { NextRequest, NextResponse } from 'next/server';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { verifyCronSecret } from '@/lib/prospecting/cron-auth';
import { runTrialActivation } from '@/lib/trial/run';

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const runId = await startCronRun('trial-activation');
  try {
    const result = await runTrialActivation(new Date());
    await finishCronRun(runId, {
      status: result.failed > 0 ? 'partial' : 'success',
      itemsSent: result.sent,
      itemsErrors: result.failed,
      details: { ...result },
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    await finishCronRun(runId, { status: 'failed', itemsErrors: 1, errorMessage: mensaje });
    return NextResponse.json({ ok: false, error: 'trial_activation_failed' }, { status: 500 });
  }
}
