/**
 * GET /api/dashboard/at-risk — citas de las próximas 48 h con riesgo de ausencia que el
 * paciente no ha confirmado. Es la lista de llamadas de recepción.
 */

import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { appointmentScope, ownProfessionalIds } from '@/lib/auth/scope';
import { loadRisks } from '@/lib/noshow/risk';

export async function GET(request: Request) {
  return withAuth(async (user: AuthenticatedUser) => {
    if (!user.shopId) return NextResponse.json({ error: 'No shop' }, { status: 404 });
    const now = new Date();
    const appts = await db.appointment.findMany({
      where: {
        shopId: user.shopId,
        ...appointmentScope(await ownProfessionalIds(db, user)),
        status: { in: ['SCHEDULED', 'CONFIRMED'] },
        patientConfirmedAt: null,
        startTime: { gt: now, lt: new Date(now.getTime() + 48 * 3_600_000) },
      },
      orderBy: { startTime: 'asc' },
      take: 200,
      select: {
        id: true, clientId: true, clientName: true, clientWhatsApp: true, startTime: true, createdAt: true,
        source: true, patientConfirmedAt: true, confirmationRequestedAt: true,
        service: { select: { name: true } }, professional: { select: { name: true } },
      },
    });
    const risks = await loadRisks(db as never, user.shopId, appts, now);
    const list = appts
      .map((a) => ({ a, r: risks.get(a.id) }))
      .filter((x) => x.r && x.r.level !== 'low')
      .sort((x, y) => y.r!.score - x.r!.score)
      .slice(0, 8)
      .map(({ a, r }) => ({
        id: a.id,
        clientName: a.clientName,
        clientWhatsApp: a.clientWhatsApp,
        startTime: a.startTime.toISOString(),
        service: a.service?.name ?? null,
        professional: a.professional?.name ?? null,
        confirmationRequested: !!a.confirmationRequestedAt,
        risk: r,
      }));
    return NextResponse.json(list);
  }, request as never);
}
