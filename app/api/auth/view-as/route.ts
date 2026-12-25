import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth-middleware';
import { VIEW_AS_COOKIE, canViewAs, isViewableRole, viewAsValue } from '@/lib/auth/view-as';

/**
 * Cambia la vista del panel: { role: 'TEAM_LEADER' | 'PROFESSIONAL' } o { role: null } para volver.
 * Mira el rol REAL: dentro de una vista, el efectivo ya no es de administrador.
 */
export async function POST(request: NextRequest) {
  return withAuth(async (user) => {
    if (!user.shopId || !canViewAs(user.realRole)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const body = await request.json().catch(() => ({}));
    const role = body?.role ?? null;
    if (role !== null && !isViewableRole(role)) return NextResponse.json({ error: 'Vista no válida.' }, { status: 400 });

    const res = NextResponse.json({ ok: true, role });
    // Sin caducidad propia: termina al cerrar el navegador.
    res.cookies.set(VIEW_AS_COOKIE, role ? viewAsValue(role, user.id, user.shopId) : '', {
      path: '/', sameSite: 'lax', httpOnly: true, secure: process.env.NODE_ENV === 'production', ...(role ? {} : { maxAge: 0 }),
    });
    return res;
  }, request);
}
