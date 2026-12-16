/**
 * Cron: envío de la secuencia de emails del motor de prospección (D-18).
 *
 *   GET /api/cron/prospect-send            envía (si PROSPECTING_ENABLED=true)
 *   GET /api/cron/prospect-send?dryRun=1   compone hasta 5 emails y los devuelve sin enviar
 */

import { NextRequest, NextResponse } from 'next/server';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { composeEmail } from '@/lib/prospecting/compose';
import { prospectingEnabled } from '@/lib/prospecting/config';
import { verifyCronSecret } from '@/lib/prospecting/cron-auth';
import { runSendCycle } from '@/lib/prospecting/send';
import { realSendDeps } from '@/lib/prospecting/send-deps';

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const now = new Date();

  if (request.nextUrl.searchParams.get('dryRun') === '1') {
    const deps = await realSendDeps();
    const [clinics, variants] = await Promise.all([deps.due(now, 5), deps.variants()]);
    const previews = [];
    for (const [i, clinic] of clinics.entries()) {
      const variant = variants[i % variants.length];
      const email = await composeEmail(
        { clinic, step: 1, variant, signupUrl: deps.signupUrl, unsubscribeUrl: deps.unsubscribeUrl(clinic.id) },
        deps.llm,
      );
      previews.push({ to: clinic.email, clinic: clinic.name, country: clinic.country, variant: variant.key, ...email });
    }
    return NextResponse.json({ ok: true, dryRun: true, previews });
  }

  if (!prospectingEnabled()) return NextResponse.json({ ok: true, skipped: 'disabled' });

  const runId = await startCronRun('prospect-send');
  try {
    const result = await runSendCycle(now, await realSendDeps());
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
