/**
 * Lista de espera (T39).
 *
 *   GET  /api/waitlist   → entradas activas de la clínica
 *   POST /api/waitlist   → alta o baja de una solicitud
 *
 * El alta exige **solicitud explícita**. Nadie entra en la lista por haber preguntado
 * precios ni por haber empezado una reserva: sin esa condición, la lista de espera acaba
 * siendo una base de contactos a la que mandar avisos de huecos.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { Role } from '@prisma/client';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { parseWindows } from '@/lib/waitlist/eligibility';

const STAFF_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER', 'PROFESSIONAL'];

/** Tope de antelación admitida, para que un valor absurdo no deje a alguien fuera siempre. */
const MAX_NOTICE_HOURS = 24 * 30;

export async function GET(request: NextRequest) {
  return withAuth(async (user: AuthenticatedUser) => {
    if (!user.shopId) {
      return NextResponse.json({ error: 'TENANT_REQUIRED' }, { status: 403 });
    }
    if (!user.role || !STAFF_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const url = new URL(request.url);
    const status = url.searchParams.get('status') ?? 'active';

    const entries = await prisma.waitlistEntry.findMany({
      where: { shopId: user.shopId, status },
      // Antigüedad: el mismo orden que usa la selección de ofertas. Si el panel ordenara
      // de otra forma, el equipo vería una lista que no coincide con a quién se avisa.
      orderBy: { requestedAt: 'asc' },
      take: 200,
      select: {
        id: true, clientId: true, professionalId: true, locationId: true,
        serviceId: true, minNoticeHours: true, windowsJson: true,
        status: true, expiresAt: true, requestedAt: true, revision: true,
      },
    });

    return NextResponse.json({ entries });
  }, request);
}

export async function POST(request: NextRequest) {
  return withAuth(async (user: AuthenticatedUser) => {
    if (!user.shopId) {
      return NextResponse.json({ error: 'TENANT_REQUIRED' }, { status: 403 });
    }
    if (!user.role || !STAFF_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body.action !== 'string') {
      return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400 });
    }

    if (body.action === 'join') {
      // La solicitud es explícita: se exige la marca, no se deduce del contexto.
      if (body.explicitRequest !== true) {
        return NextResponse.json({ error: 'EXPLICIT_REQUEST_REQUIRED' }, { status: 400 });
      }

      if (typeof body.clientId !== 'string' || typeof body.serviceId !== 'string') {
        return NextResponse.json({ error: 'CLIENT_AND_SERVICE_REQUIRED' }, { status: 400 });
      }

      // Cliente y servicio deben ser de esta clínica.
      const [client, service] = await Promise.all([
        prisma.client.findFirst({
          where: { id: body.clientId, shopId: user.shopId }, select: { id: true },
        }),
        prisma.service.findFirst({
          where: { id: body.serviceId, shopId: user.shopId }, select: { id: true },
        }),
      ]);
      if (!client || !service) {
        return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
      }

      // Profesional y sede, si se indican, también.
      if (typeof body.professionalId === 'string') {
        const pro = await prisma.professional.findFirst({
          where: { id: body.professionalId, shopId: user.shopId }, select: { id: true },
        });
        if (!pro) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
      }

      const minNoticeHours = Number.isInteger(body.minNoticeHours)
        ? (body.minNoticeHours as number)
        : 2;
      if (minNoticeHours < 0 || minNoticeHours > MAX_NOTICE_HOURS) {
        return NextResponse.json({ error: 'INVALID_NOTICE' }, { status: 400 });
      }

      // Las franjas se validan al entrar, no al ofrecer: un JSON ilegible guardado dejaría
      // a la persona sin recibir ofertas y nadie sabría por qué.
      const windowsJson = typeof body.windowsJson === 'string' ? body.windowsJson : '[]';
      if (!parseWindows(windowsJson).ok) {
        return NextResponse.json({ error: 'INVALID_WINDOWS' }, { status: 400 });
      }

      const entry = await prisma.waitlistEntry.create({
        data: {
          shopId: user.shopId,
          clientId: body.clientId,
          serviceId: body.serviceId,
          professionalId: typeof body.professionalId === 'string' ? body.professionalId : null,
          locationId: typeof body.locationId === 'string' ? body.locationId : null,
          minNoticeHours,
          windowsJson,
          status: 'active',
          expiresAt: typeof body.expiresAt === 'string' ? new Date(body.expiresAt) : null,
        },
        select: { id: true, requestedAt: true, revision: true },
      });

      return NextResponse.json(entry, { status: 201 });
    }

    if (body.action === 'leave') {
      if (typeof body.entryId !== 'string') {
        return NextResponse.json({ error: 'ENTRY_REQUIRED' }, { status: 400 });
      }

      const updated = await prisma.waitlistEntry.updateMany({
        where: { id: body.entryId, shopId: user.shopId, status: 'active' },
        data: { status: 'cancelled', revision: { increment: 1 } },
      });

      if (updated.count !== 1) {
        return NextResponse.json({ error: 'NOT_FOUND_OR_INACTIVE' }, { status: 404 });
      }

      // Las ofertas vivas de quien se da de baja dejan de tener sentido.
      await prisma.slotOffer.updateMany({
        where: { shopId: user.shopId, waitlistEntryId: body.entryId, status: 'offered' },
        data: { status: 'cancelled', cancelReason: 'entry_cancelled', revision: { increment: 1 } },
      });

      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'UNKNOWN_ACTION' }, { status: 400 });
  }, request);
}
