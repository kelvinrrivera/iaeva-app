import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { withAuthAndRole, type AuthenticatedUser } from '@/lib/auth-middleware';

/**
 * GET — profesionales de la agenda de la clínica activa, tengan o no cuenta para entrar.
 *
 * No es la lista de miembros: a un profesional se le pueden dar citas sin que use la app.
 */
export async function GET(request: Request) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            if (!authUser.shopId) return NextResponse.json({ error: 'Sin clínica activa' }, { status: 403 });
            const rows = await db.professional.findMany({
                where: { shopId: authUser.shopId },
                select: {
                    id: true, name: true, userId: true,
                    _count: { select: { availability: true, appointments: { where: { startTime: { gte: new Date() }, status: { in: ['SCHEDULED', 'CONFIRMED'] } } } } },
                },
                orderBy: { name: 'asc' },
            });
            return NextResponse.json(rows.map((p) => ({
                id: p.id, name: p.name, hasAccess: !!p.userId, hasSchedule: p._count.availability > 0, upcoming: p._count.appointments,
            })));
        } catch (error) {
            console.error('Fetch Professionals Error:', error);
            return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
        }
    }, request as any, ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER']);
}
