/**
 * Preguntas frecuentes (T23).
 *
 *   GET  /api/knowledge/faqs    → catálogo de la clínica
 *   POST /api/knowledge/faqs    → crear, editar, aprobar o archivar
 *
 * El servicio (`lib/knowledge/faq-service.ts`) existía y estaba probado, pero no había
 * ruta: el catálogo solo se podía tocar desde código o desde el seed.
 *
 * **Aprobar exige permiso de administración.** Una FAQ aprobada es lo que el asistente le
 * dice a cualquiera que pregunte; no es un botón de conveniencia.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { Role } from '@prisma/client';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import {
  createFaq, updateFaq, approveFaq, archiveFaq, faqHistory,
} from '@/lib/knowledge/faq-service';

// El asistente es de toda la clínica: un profesional no lo configura ni ve qué preguntan pacientes de otros.
const STAFF_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER'];
const APPROVER_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER'];

const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  CLINICAL_REVIEW_REQUIRED: 422,
  ALREADY_APPROVED: 409,
  EMPTY_CONTENT: 400,
};

export async function GET(request: NextRequest) {
  return withAuth(async (user: AuthenticatedUser) => {
    if (!user.shopId) {
      return NextResponse.json({ error: 'TENANT_REQUIRED' }, { status: 403 });
    }
    if (!user.role || !STAFF_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const url = new URL(request.url);
    const historyOf = url.searchParams.get('history');

    // El historial dice qué se respondió y desde cuándo, que es lo que hace falta cuando
    // un paciente dice «pues a mí me dijeron otra cosa».
    if (historyOf) {
      return NextResponse.json({
        revisions: await faqHistory(prisma, { shopId: user.shopId }, historyOf),
      });
    }

    const faqs = await prisma.fAQ.findMany({
      where: { shopId: user.shopId, status: { not: 'archived' } },
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      take: 300,
      select: {
        id: true, question: true, answer: true, status: true,
        clinicalReviewRequired: true, expiresAt: true, revision: true,
        approvedAt: true, updatedAt: true,
      },
    });

    return NextResponse.json({
      faqs,
      // Para que el panel pueda decir por qué un botón está deshabilitado.
      canApprove: APPROVER_ROLES.includes(user.role),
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

    const ctx = { shopId: user.shopId, actorId: user.id };

    // Una caducidad ilegible se trata como ausente, no como «hoy»: convertir un dato
    // malformado en una fecha pasada retiraría la FAQ sin decir por qué.
    const expira =
      typeof body.expiresAt === 'string' && body.expiresAt
        ? new Date(body.expiresAt)
        : null;
    const expiresAt = expira && !Number.isNaN(expira.getTime()) ? expira : null;

    if (body.action === 'create' || body.action === 'update') {
      if (typeof body.question !== 'string' || typeof body.answer !== 'string') {
        return NextResponse.json({ error: 'QUESTION_AND_ANSWER_REQUIRED' }, { status: 400 });
      }

      const input = {
        question: body.question,
        answer: body.answer,
        clinicalReviewRequired: body.clinicalReviewRequired === true,
        expiresAt,
      };

      const result = body.action === 'create'
        ? await createFaq(prisma, ctx, input)
        : typeof body.faqId === 'string'
          ? await updateFaq(prisma, ctx, body.faqId, input)
          : null;

      if (!result) {
        return NextResponse.json({ error: 'FAQ_ID_REQUIRED' }, { status: 400 });
      }
      if (!result.ok) {
        return NextResponse.json(
          { error: result.code, detail: result.detail },
          { status: STATUS_BY_CODE[result.code] ?? 400 },
        );
      }
      return NextResponse.json(result);
    }

    if (body.action === 'approve' || body.action === 'archive') {
      if (typeof body.faqId !== 'string') {
        return NextResponse.json({ error: 'FAQ_ID_REQUIRED' }, { status: 400 });
      }

      if (!APPROVER_ROLES.includes(user.role)) {
        return NextResponse.json(
          {
            error: 'FORBIDDEN',
            detail:
              'Aprobar o retirar una respuesta cambia lo que el asistente dice a todos ' +
              'los pacientes. Requiere permiso de administración.',
          },
          { status: 403 },
        );
      }

      const result = body.action === 'approve'
        ? await approveFaq(prisma, ctx, body.faqId, {
            // Quien aprueba firma también la revisión clínica cuando la FAQ lo exige.
            // No se deduce del texto: marcarlo es decisión de quien la escribe.
            clinicalReviewerId:
              typeof body.clinicalReviewerId === 'string'
                ? body.clinicalReviewerId
                : undefined,
          })
        : await archiveFaq(prisma, ctx, body.faqId);

      if (!result.ok) {
        return NextResponse.json(
          { error: result.code, detail: result.detail },
          { status: STATUS_BY_CODE[result.code] ?? 400 },
        );
      }
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: 'UNKNOWN_ACTION' }, { status: 400 });
  }, request);
}
