/**
 * Importar pacientes y citas futuras desde otro programa.
 *
 *   POST /api/import  { kind, rows, dryRun, defaultServiceId?, defaultProfessionalId? }
 *
 * La pantalla lee el fichero y manda las filas por tandas; aquí se valida cada una
 * (lib/import/engine.ts).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { db } from '@/lib/database';
import { withAuthAndRole, type AuthenticatedUser } from '@/lib/auth-middleware';
import { CLINIC_MANAGER_ROLES } from '@/lib/auth/route-roles';
import { importAppointments, importPatients, MAX_APPOINTMENT_ROWS, MAX_PATIENT_ROWS } from '@/lib/import/engine';
import type { ImportRow } from '@/lib/import/csv';

export const maxDuration = 60;

const optionalId = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

export async function POST(request: NextRequest) {
  return withAuthAndRole(async (user: AuthenticatedUser) => {
    if (!user.shopId) return NextResponse.json({ error: 'Sin clínica activa' }, { status: 403 });

    const body = await request.json().catch(() => null);
    const kind = body?.kind;
    const rows = body?.rows;
    const max = kind === 'patients' ? MAX_PATIENT_ROWS : kind === 'appointments' ? MAX_APPOINTMENT_ROWS : 0;
    if (
      !max || !Array.isArray(rows) || rows.length === 0 || rows.length > max ||
      !rows.every((r) => r && typeof r === 'object' && Number.isInteger(r.line))
    ) {
      return NextResponse.json({ error: 'Datos no válidos' }, { status: 400 });
    }

    const shop = await db.shop.findUnique({
      where: { id: user.shopId }, select: { id: true, country: true, timezone: true },
    });
    if (!shop) return NextResponse.json({ error: 'Clínica no encontrada' }, { status: 404 });

    // Sin `dryRun: false` explícito no se escribe nada.
    const dryRun = body.dryRun !== false;
    try {
      const results = kind === 'patients'
        ? await importPatients(db, shop, rows as ImportRow[], dryRun)
        : await importAppointments(db, shop, rows as ImportRow[], {
            dryRun,
            defaultServiceId: optionalId(body.defaultServiceId),
            defaultProfessionalId: optionalId(body.defaultProfessionalId),
          });
      return NextResponse.json({ results });
    } catch (err) {
      // El mensaje de Prisma puede llevar datos de la fila: solo el tipo de error.
      console.error('[import] Fallo al importar', { kind, name: err instanceof Error ? err.name : 'unknown' });
      return NextResponse.json({ error: 'No se pudo importar esta tanda' }, { status: 500 });
    }
  }, request, [...CLINIC_MANAGER_ROLES]);
}
