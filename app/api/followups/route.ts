/**
 * Seguimientos administrativos (T38).
 *
 *   GET  /api/followups           → inscripciones de la clínica
 *   POST /api/followups           → inscribir un caso, o detener una inscripción
 *
 * La ruta **no dispara envíos**: eso lo hace el worker en su ciclo, con la relectura que
 * exige el plan. Una ruta que enviara al momento se saltaría las 48 horas de separación y
 * el horario autorizado, que son justamente las reglas que protegen al paciente.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { Role } from '@prisma/client';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import {
  enrollInFollowup,
  stopFollowup,
  stopFollowupsForCase,
} from '@/lib/followup/enroll';
import { JOURNEY_VERSIONS, type FollowupJourney } from '@/lib/followup/types';

const STAFF_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER', 'PROFESSIONAL'];

function isJourney(value: unknown): value is FollowupJourney {
  return typeof value === 'string' && value in JOURNEY_VERSIONS;
}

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

    const rows = await prisma.followupEnrollment.findMany({
      where: { shopId: user.shopId, status },
      orderBy: { nextContactAt: 'asc' },
      take: 100,
      select: {
        id: true, caseId: true, clientId: true, journey: true,
        journeyVersion: true, status: true, stopReason: true,
        contactsSent: true, lastContactAt: true, nextContactAt: true,
        revision: true, createdAt: true,
      },
    });

    return NextResponse.json({
      enrollments: rows,
      // Se devuelven las reglas vigentes para que el panel pueda explicar por qué un
      // contacto está programado cuando lo está, en vez de mostrar una fecha sin motivo.
      versions: JOURNEY_VERSIONS,
    });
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

    const ctx = { shopId: user.shopId };

    if (body.action === 'enroll') {
      if (typeof body.caseId !== 'string' || !isJourney(body.journey)) {
        return NextResponse.json({ error: 'CASE_AND_JOURNEY_REQUIRED' }, { status: 400 });
      }

      // El caso debe ser de esta clínica. Sin esto, conocer un id ajeno bastaría para
      // programar contactos a un paciente de otra.
      const owned = await prisma.administrativeCase.findFirst({
        where: { id: body.caseId, shopId: user.shopId },
        select: { id: true, clientId: true, conversationId: true, status: true },
      });
      if (!owned) {
        return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
      }

      // Inscribir un caso ya cerrado programaría un contacto sobre algo resuelto.
      if (owned.status !== 'open' && owned.status !== 'claimed') {
        return NextResponse.json({ error: 'CASE_NOT_OPEN' }, { status: 409 });
      }

      const result = await enrollInFollowup(prisma, ctx, {
        caseId: owned.id,
        clientId: owned.clientId,
        conversationId: owned.conversationId,
        journey: body.journey,
      });

      return NextResponse.json(result, { status: result.duplicate ? 200 : 201 });
    }

    if (body.action === 'stop') {
      // Detener por caso y no por paciente: quien responde sobre una gestión no ha dicho
      // nada sobre las demás.
      if (typeof body.caseId === 'string') {
        const owned = await prisma.administrativeCase.findFirst({
          where: { id: body.caseId, shopId: user.shopId },
          select: { id: true },
        });
        if (!owned) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });

        const r = await stopFollowupsForCase(prisma, ctx, owned.id, 'case_resolved');
        return NextResponse.json({ ok: true, ...r });
      }

      if (typeof body.enrollmentId === 'string') {
        const r = await stopFollowup(
          prisma, ctx, { enrollmentId: body.enrollmentId }, 'case_resolved',
        );
        if (!r.stopped) {
          return NextResponse.json({ error: 'NOT_FOUND_OR_INACTIVE' }, { status: 404 });
        }
        return NextResponse.json({ ok: true });
      }

      return NextResponse.json({ error: 'CASE_OR_ENROLLMENT_REQUIRED' }, { status: 400 });
    }

    return NextResponse.json({ error: 'UNKNOWN_ACTION' }, { status: 400 });
  }, request);
}
