/**
 * GET /api/dashboard/value — lo que IAEVA consiguió en los últimos 30 días.
 * Ver lib/reports/value.ts para qué cuenta y qué no.
 */

import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { withAuthAndRole, type AuthenticatedUser } from '@/lib/auth-middleware';
import { computeValueReport } from '@/lib/reports/value';

export async function GET(request: Request) {
  // D1: el Resumen (con ingresos) es de dueño y responsable, igual que en el menú.
  return withAuthAndRole(async (user: AuthenticatedUser) => {
    if (!user.shopId) return NextResponse.json({ error: 'No shop' }, { status: 404 });
    const shop = await db.shop.findUnique({ where: { id: user.shopId }, select: { timezone: true, currency: true } });
    if (!shop) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 86_400_000);
    const report = await computeValueReport(db as never, { shopId: user.shopId, timeZone: shop.timezone, from, to });
    return NextResponse.json({ ...report, currency: shop.currency });
  }, request as never, ['ORG_ADMIN', 'SUPER_ADMIN', 'TEAM_LEADER']);
}
