/**
 * Contexto administrativo de una conversación (T47).
 *
 *   GET /api/inbox/conversations/[id]/context
 *
 * **Mínimo dato.** Próxima cita, gestiones abiertas, idioma preferido, nombre de WhatsApp
 * y un resumen administrativo de visitas (cuántas, última, ausencias). No va el historial
 * clínico ni las notas del equipo sobre el paciente: esta pantalla está abierta todo el
 * día delante de una sala de espera.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { db } from '@/lib/database';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { canAccessConversation, canAssign } from '@/lib/inbox/permissions';
import { appointmentScope, ownProfessionalIds } from '@/lib/auth/scope';
import { phoneLookupVariants } from '@/lib/phone';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id } = await params;

    const access = await canAccessConversation(
      prisma, user, id,
    );
    if (!access.allowed) {
      return NextResponse.json({ error: access.code, detail: access.detail }, { status: 403 });
    }

    const conv = await db.whatsAppConversation.findUniqueOrThrow({
      where: { id },
      select: { phoneNumber: true, humanTakerId: true, contactName: true, controlMode: true },
    });

    // El paciente puede estar guardado con otro formato que el número de WhatsApp.
    const variants = phoneLookupVariants(conv.phoneNumber);
    const client = await db.client.findFirst({
      where: { shopId: access.shopId, phoneNumber: { in: variants } },
      select: { id: true, name: true, preferredLocale: true, email: true, createdAt: true },
    });

    // Un profesional ve el resumen de sus citas con el paciente, no el de sus compañeros.
    const own = appointmentScope(await ownProfessionalIds(prisma, user));
    const apptWhere = { shopId: access.shopId, ...own, clientWhatsApp: { in: variants } };
    const [visits, lastVisit, noShows] = await Promise.all([
      db.appointment.count({ where: { ...apptWhere, status: 'COMPLETED' } }),
      db.appointment.findFirst({
        where: { ...apptWhere, status: 'COMPLETED' },
        orderBy: { startTime: 'desc' },
        select: { startTime: true },
      }),
      db.appointment.count({ where: { ...apptWhere, status: 'NO_SHOW' } }),
    ]);

    const [nextAppointment, openCases, assignee] = await Promise.all([
      db.appointment.findFirst({
        where: {
          shopId: access.shopId,
          ...own,
          clientWhatsApp: { in: variants },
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

    // Para los botones de la cabecera: con quién se puede compartir y si se puede retomar
    // la conversación pasadas 24 h (plantilla aprobada por Meta).
    const [equipo, seguimiento] = await Promise.all([
      db.membership.findMany({
        where: { shopId: access.shopId, status: 'ACTIVE' },
        select: { userId: true, user: { select: { name: true, email: true } } },
      }),
      db.whatsAppTemplate.findFirst({
        where: { shopId: access.shopId, purpose: 'conversation_followup' },
        select: { status: true, bodyText: true },
      }),
    ]);

    return NextResponse.json({
      controlMode: conv.controlMode,
      canReassign: canAssign(user),
      team: equipo.map((m) => ({ id: m.userId, name: m.user?.name || m.user?.email || 'Sin nombre' })),
      followupTemplate: seguimiento ? { status: seguimiento.status, text: seguimiento.bodyText } : null,
      phoneNumber: conv.phoneNumber,
      clientId: client?.id ?? null,
      clientName: client?.name ?? null,
      whatsappName: conv.contactName ?? null,
      email: client?.email ?? null,
      clientSince: client?.createdAt.toISOString() ?? null,
      visits,
      lastVisit: lastVisit?.startTime.toISOString() ?? null,
      noShows,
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
