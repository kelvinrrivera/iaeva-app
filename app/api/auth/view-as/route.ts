import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { withAuth } from '@/lib/auth-middleware';
import { VIEW_AS_COOKIE, canViewAs, isViewableRole, viewAsValue } from '@/lib/auth/view-as';

/**
 * Cambia la vista del panel: { role } con un rol de VIEWABLE_ROLES, o { role: null } para volver.
 * En la vista de profesional, `professionalId` dice de quién; sin él, el que más citas tiene por venir.
 * Mira el rol REAL: dentro de una vista, el efectivo ya no es de administrador.
 */
export async function POST(request: NextRequest) {
  return withAuth(async (user) => {
    if (!user.shopId || !canViewAs(user.realRole)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const body = await request.json().catch(() => ({}));
    const role = body?.role ?? null;
    if (role !== null && !isViewableRole(role)) return NextResponse.json({ error: 'Vista no válida.' }, { status: 400 });

    let professionalId: string | null = null;
    if (role === 'PROFESSIONAL') {
      if (body.professionalId) {
        const p = await db.professional.findFirst({ where: { id: String(body.professionalId), shopId: user.shopId }, select: { id: true } });
        if (!p) return NextResponse.json({ error: 'Profesional no encontrado.' }, { status: 404 });
        professionalId = p.id;
      } else {
        const [busiest] = await db.appointment.groupBy({
          by: ['professionalId'], where: { shopId: user.shopId, startTime: { gte: new Date() }, status: { not: 'CANCELLED' } },
          _count: { id: true }, orderBy: { _count: { id: 'desc' } }, take: 1,
        });
        professionalId = busiest?.professionalId
          ?? (await db.professional.findFirst({ where: { shopId: user.shopId }, orderBy: { createdAt: 'asc' }, select: { id: true } }))?.id ?? null;
      }
    }

    const res = NextResponse.json({ ok: true, role });
    // Sin caducidad propia: termina al cerrar el navegador.
    res.cookies.set(VIEW_AS_COOKIE, role ? viewAsValue(role, user.id, user.shopId, professionalId) : '', {
      path: '/', sameSite: 'lax', httpOnly: true, secure: process.env.NODE_ENV === 'production', ...(role ? {} : { maxAge: 0 }),
    });
    return res;
  }, request);
}
