/**
 * GET /api/finance/summary?period=today|week|month
 *
 * Cobros, citas sin cobrar y deudas de la clínica activa.
 */

import { NextRequest, NextResponse } from 'next/server';
import { withAuthAndRole, type AuthenticatedUser } from '@/lib/auth-middleware';
import { db } from '@/lib/database';
import { financeSummary, type FinancePeriod } from '@/lib/finance/summary';

export async function GET(request: NextRequest) {
    // D1: Finanzas es del dueño, igual que en el menú.
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const shop = authUser.shopId
                ? await db.shop.findUnique({ where: { id: authUser.shopId }, select: { id: true, timezone: true } })
                : null;
            if (!shop) return NextResponse.json({ error: 'Shop not found' }, { status: 404 });

            const asked = new URL(request.url).searchParams.get('period');
            const period: FinancePeriod = asked === 'week' || asked === 'month' ? asked : 'today';
            return NextResponse.json(await financeSummary(db, shop, period));
        } catch (error) {
            console.error('[Finance Summary]', error);
            return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
        }
    }, request as any, ['ORG_ADMIN', 'SUPER_ADMIN']);
}
