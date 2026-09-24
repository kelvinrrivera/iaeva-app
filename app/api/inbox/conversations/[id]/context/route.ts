/**
 * Contexto administrativo de una conversación (T47).
 *
 *   GET /api/inbox/conversations/[id]/context
 *
 * **Mínimo dato.** Próxima cita, gestiones abiertas e idioma preferido. No va el historial
 * clínico ni las notas del equipo sobre el paciente: esta pantalla está abierta todo el
 * día delante de una sala de espera.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { db } from '@/lib/database';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { canAccessConversation } from '@/lib/inbox/permissions';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id } = await params;

    const access = await canAccessConversation(
      prisma, { id: user.id, shopId: user.shopId, role: user.role }, id,
    );
    if (!access.allowed) {
      return NextResponse.json({ error: access.code, detail: access.detail }, { status: 403 });
    }

    const conv = await db.whatsAppConversation.findUniqueOrThrow({
      where: { id },
      select: { phoneNumber: true, humanTakerId: true },
    });

    const client = await db.client.findFirst({
      where: { shopId: access.shopId, phoneNumber: conv.phoneNumber },
      select: { id: true, name: true, preferredLocale: true },
    });

    const [nextAppointment, openCases, assignee] = await Promise.all([
      db.appointment.findFirst({
        where: {
          shopId: access.shopId,
          clientWhatsApp: conv.phoneNumber,
          startTime: { gte: new Date() },
          status: { in: ['SCHEDULED', 'CONFIRMED'] },
        },
        orderBy: { startTime: 'asc' },
        select: { id: true, startTime: true, service: { select: { name: true } } },
      }),
      client
        ? db.administrativeCase.findMany({
            where: {
              shopId: access.shopId,
              clientId: client.id,
              status: { in: ['open', 'claimed'] },
            },
            orderBy: { dueAt: { sort: 'asc', nulls: 'last' } },
            take: 5,
            select: { id: true, type: true, nextAction: true },
          })
        : Promise.resolve([]),
      conv.humanTakerId
        ? db.user.findUnique({
            where: { id: conv.humanTakerId },
            select: { name: true },
          })
        : Promise.resolve(null),
    ]);

    return NextResponse.json({
      phoneNumber: conv.phoneNumber,
      clientName: client?.name ?? null,
      preferredLocale: client?.preferredLocale ?? null,
      nextAppointment: nextAppointment
        ? {
            id: nextAppointment.id,
            startTime: nextAppointment.startTime.toISOString(),
            serviceName: nextAppointment.service?.name ?? 'Servicio',
          }
        : null,
      openCases,
      assigneeName: assignee?.name ?? null,
      // Para que el compositor sepa si ofrecer texto libre sin adivinarlo.
      assigneeId: conv.humanTakerId,
    });
  }, request);
}
