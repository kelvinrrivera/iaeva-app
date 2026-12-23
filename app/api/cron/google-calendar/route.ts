/**
 * Cron: lee Google Calendar de las clínicas conectadas y sube las citas que falten.
 *
 *   GET /api/cron/google-calendar
 *
 * Cada 5 minutos: es lo máximo que tarda un evento de Google en ocupar la agenda.
 * Ver lib/integrations/google-calendar.ts.
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { runGoogleCalendarCycle } from '@/lib/integrations/google-calendar';

export const maxDuration = 60;

function verifyCronSecret(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[google-calendar] CRON_SECRET no está configurado');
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

  const runId = await startCronRun('google-calendar');
  try {
    const result = await runGoogleCalendarCycle();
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
    return NextResponse.json({ ok: false, error: 'google_calendar_failed' }, { status: 500 });
  }
}
