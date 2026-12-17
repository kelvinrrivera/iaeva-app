/**
 * Cron: descubrimiento diario de clínicas para el motor de prospección (D-18).
 *
 *   GET /api/cron/prospect-discover
 *
 * Busca fichas en DataForSEO, lee la web de cada clínica y deja en cola las elegibles.
 * Corre con el motor «Encendido» o «En pausa»; no hace nada si está «Apagado».
 */

import { NextRequest, NextResponse } from 'next/server';
import { canRun } from '@/lib/prospecting/control';
import { getControl } from '@/lib/prospecting/control-store';
import { verifyCronSecret } from '@/lib/prospecting/cron-auth';
import { runDiscovery } from '@/lib/prospecting/run-discovery';

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const control = await getControl();
  if (!canRun(control.mode, 'discover')) return NextResponse.json({ ok: true, skipped: control.mode });
  return NextResponse.json(await runDiscovery(control));
}
