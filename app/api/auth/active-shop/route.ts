import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth-utils';
import { listActiveMemberships } from '@/lib/tenancy/context';
import { ACTIVE_SHOP_COOKIE, ACTIVE_SHOP_COOKIE_MAX_AGE } from '@/lib/tenancy/active-shop-server';

/**
 * Elige la clínica activa (E2E-H5). Solo acepta una clínica donde la persona tiene
 * membresía activa de personal. La cookie no es una credencial: cada petición vuelve a
 * contrastarla con la base de datos.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const shopId = typeof body?.shopId === 'string' ? body.shopId.trim() : '';
  if (!shopId) return NextResponse.json({ error: 'Falta la clínica.' }, { status: 400 });

  const memberships = await listActiveMemberships(prisma as never, user.id);
  if (!memberships.some((m) => m.shopId === shopId)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const res = NextResponse.json({ ok: true, shopId });
  res.cookies.set(ACTIVE_SHOP_COOKIE, shopId, {
    path: '/',
    sameSite: 'lax',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    maxAge: ACTIVE_SHOP_COOKIE_MAX_AGE,
  });
  return res;
}
