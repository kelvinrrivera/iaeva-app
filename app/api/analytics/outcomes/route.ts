/**
 * Resultados y coste por atención (T42).
 *
 *   GET /api/analytics/outcomes?from=…&to=…        → métricas del periodo
 *   GET /api/analytics/outcomes?…&format=export    → agregado exportable
 *
 * **Lo que devuelve es descriptivo, no causal.** La respuesta lo dice
 * (`interpretation: 'descriptive'`) y el panel debe mostrarlo: que las citas subieran el
 * mes que se activaron los recordatorios no demuestra que fueran los recordatorios.
 * Demostrar causa exige el estudio de T44 con cohortes y línea base.
 *
 * **El export no lleva datos de pacientes.** Ni nombres, ni teléfonos, ni servicios: solo
 * recuentos e importes. Se cumple porque `toExportableAggregate` no tiene acceso a eso, no
 * porque quien llame se acuerde de filtrarlo.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { Role } from '@prisma/client';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { computeOutcomeMetrics, toExportableAggregate } from '@/lib/outcomes/metrics';

/** Ver las métricas propias. */
const STAFF_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER'];

/**
 * Exportar exige administración.
 *
 * Un agregado que sale de la aplicación acaba en una hoja de cálculo o en una
 * presentación, y desde ahí no hay vuelta atrás. Aunque no lleve datos de pacientes, quién
 * puede sacarlo es una decisión de la clínica.
 */
const EXPORT_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN'];

/** Periodo máximo consultable de una vez. */
const MAX_WINDOW_DAYS = 366;

export async function GET(request: NextRequest) {
  return withAuth(async (user: AuthenticatedUser) => {
    if (!user.shopId) {
      return NextResponse.json({ error: 'TENANT_REQUIRED' }, { status: 403 });
    }
    if (!user.role || !STAFF_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const url = new URL(request.url);
    const format = url.searchParams.get('format');

    if (format === 'export' && !EXPORT_ROLES.includes(user.role)) {
      return NextResponse.json(
        {
          error: 'FORBIDDEN',
          detail: 'Exportar requiere permiso de administración de la clínica.',
        },
        { status: 403 },
      );
    }

    // Por defecto, el mes en curso.
    const ahora = new Date();
    const porDefectoDesde = new Date(
      Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), 1),
    );

    const from = parseDate(url.searchParams.get('from')) ?? porDefectoDesde;
    const to = parseDate(url.searchParams.get('to')) ?? ahora;

    if (from >= to) {
      return NextResponse.json(
        { error: 'INVALID_WINDOW', detail: 'El inicio debe ser anterior al fin.' },
        { status: 400 },
      );
    }

    const dias = (to.getTime() - from.getTime()) / 86_400_000;
    if (dias > MAX_WINDOW_DAYS) {
      return NextResponse.json(
        {
          error: 'WINDOW_TOO_LARGE',
          detail: `El periodo no puede superar ${MAX_WINDOW_DAYS} días.`,
        },
        { status: 400 },
      );
    }

    const metrics = await computeOutcomeMetrics(
      prisma,
      { shopId: user.shopId },
      { from, to },
    );

    if (format === 'export') {
      return NextResponse.json(toExportableAggregate(metrics));
    }

    return NextResponse.json(metrics);
  }, request);
}

/** Fecha ISO, o `null` si falta o no se entiende. Una fecha ilegible no se adivina. */
function parseDate(raw: string | null): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}
