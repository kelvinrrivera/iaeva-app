/**
 * Aceptación de una oferta de hueco (T39).
 *
 *   POST /api/slot-offers/:id/accept
 *
 * ## Quién puede llamar
 *
 * El paciente, desde el enlace que recibió, o el equipo en su nombre. En ambos casos la
 * titularidad se comprueba en servidor: `acceptOffer` filtra por `clientId`, y una oferta
 * dirigida a otra persona se comporta como inexistente. Decir «no es tuya» confirmaría que
 * existe y para quién.
 *
 * ## Qué no hace
 *
 * No decide disponibilidad ni crea la cita por su cuenta: delega en `acceptOffer`, que a su
 * vez delega en `createBooking`. La restricción de solapamiento vive en la base, que es el
 * único sitio donde una carrera se resuelve de verdad.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { Role } from '@prisma/client';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { acceptOffer } from '@/lib/waitlist/offers';

const STAFF_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER', 'RECEPTIONIST'];

/** Códigos que el paciente puede ver. Ninguno revela actividad de otras personas. */
const STATUS_BY_CODE: Record<string, number> = {
  OFFER_EXPIRED: 410,              // Gone: el plazo pasó
  OFFER_NOT_FOUND: 404,
  SLOT_NO_LONGER_AVAILABLE: 409,
  OFFER_ALREADY_USED: 409,
};

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id: offerId } = await params;

    if (!user.shopId) {
      return NextResponse.json({ error: 'TENANT_REQUIRED' }, { status: 403 });
    }
    if (!user.role || !STAFF_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body.clientId !== 'string') {
      return NextResponse.json({ error: 'CLIENT_REQUIRED' }, { status: 400 });
    }

    const result = await acceptOffer(
      prisma,
      { shopId: user.shopId },
      { offerId, clientId: body.clientId },
    );

    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.code,
          // Solo horas libres. Nunca nombres, ni cuántas citas hay, ni de quién.
          alternatives: result.alternatives,
        },
        { status: STATUS_BY_CODE[result.code] ?? 409 },
      );
    }

    return NextResponse.json({
      ok: true,
      appointmentId: result.appointmentId,
      startsAt: result.startsAt,
      endsAt: result.endsAt,
      // `reused: true` significa que la cita ya existía: un reintento, no una segunda cita.
      reused: result.reused,
    });
  }, request);
}
