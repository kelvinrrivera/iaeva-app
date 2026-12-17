/**
 * Cron: envío de la secuencia de emails del motor de prospección (D-18).
 *
 *   GET /api/cron/prospect-send            envía si el motor está «Encendido» (/admin/prospeccion)
 *   GET /api/cron/prospect-send?dryRun=1   compone hasta 5 emails y los devuelve sin enviar
 */

import { NextRequest, NextResponse } from 'next/server';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { canRun } from '@/lib/prospecting/control';
import { getControl, logMonthlyOnce } from '@/lib/prospecting/control-store';
import { verifyCronSecret } from '@/lib/prospecting/cron-auth';
import { previewEmails } from '@/lib/prospecting/preview';
import { runSendCycle } from '@/lib/prospecting/send';
import { realSendDeps } from '@/lib/prospecting/send-deps';

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const now = new Date();
  const control = await getControl();

  if (request.nextUrl.searchParams.get('dryRun') === '1') {
    return NextResponse.json({ ok: true, dryRun: true, previews: await previewEmails(control, now) });
  }
  if (!canRun(control.mode, 'send')) return NextResponse.json({ ok: true, skipped: control.mode });

  const runId = await startCronRun('prospect-send');
  try {
    const result = await runSendCycle(now, await realSendDeps(control));
    if (result.paused === 'budget') {
      await logMonthlyOnce('budget', `Tope de ${control.monthlyBudgetUsd} USD alcanzado: envíos parados hasta el día 1`, now);
    }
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
    return NextResponse.json({ ok: false, error: 'prospect_send_failed' }, { status: 500 });
  }
}
