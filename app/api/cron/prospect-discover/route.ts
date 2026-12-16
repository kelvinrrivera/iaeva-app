/**
 * Cron: descubrimiento diario de clínicas para el motor de prospección (D-18).
 *
 *   GET /api/cron/prospect-discover
 *
 * Busca fichas en DataForSEO, lee la web de cada clínica y deja en cola las elegibles.
 * No hace nada si PROSPECTING_ENABLED no es "true".
 */

import { NextRequest, NextResponse } from 'next/server';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { prospectingEnabled } from '@/lib/prospecting/config';
import { verifyCronSecret } from '@/lib/prospecting/cron-auth';
import { runDiscoveryCycle } from '@/lib/prospecting/discover';
import { realDiscoveryDeps } from '@/lib/prospecting/discover-deps';

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!prospectingEnabled()) return NextResponse.json({ ok: true, skipped: 'disabled' });

  const runId = await startCronRun('prospect-discover');
  try {
    const result = await runDiscoveryCycle(new Date(), realDiscoveryDeps());
    await finishCronRun(runId, { status: 'success', itemsSent: result.added, details: { ...result } });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    await finishCronRun(runId, { status: 'failed', itemsErrors: 1, errorMessage: mensaje });
    return NextResponse.json({ ok: false, error: 'prospect_discover_failed' }, { status: 500 });
  }
}
