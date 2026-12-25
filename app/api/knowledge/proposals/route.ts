/**
 * Propuestas de conocimiento (T40).
 *
 *   GET  /api/knowledge/proposals   → lagunas pendientes, las más frecuentes primero
 *   POST /api/knowledge/proposals   → redactar, publicar o retirar
 *
 * La ruta **no registra lagunas**: eso lo hace el agente cuando no sabe responder algo
 * (`registerGap`), con el tema ya redactado. Exponerlo aquí invitaría a pegar el mensaje
 * del paciente en el formulario, que es justo lo que el módulo evita.
 *
 * ## Quién puede publicar
 *
 * Publicar cambia lo que el asistente responde **a todos los pacientes de la clínica**.
 * Redactar un borrador puede hacerlo cualquiera del equipo; publicarlo y retirarlo, no:
 * una respuesta equivocada sobre precios, cobertura u horarios se propaga sin que nadie la
 * vuelva a leer.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { Role } from '@prisma/client';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import {
  draftProposal,
  publishProposal,
  rollbackProposal,
  listPendingProposals,
} from '@/lib/knowledge/proposals';

/** Quién puede escribir un borrador. */
// El asistente es de toda la clínica: un profesional no lo configura ni ve qué preguntan pacientes de otros.
const STAFF_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER'];

/** Quién puede publicar o retirar. Ver la nota de cabecera. */
const PUBLISHER_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER'];

/** Códigos que corresponden a un error del cliente, no del servidor. */
const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  MISSING_SOURCE: 422,
  MISSING_ANSWER: 422,
  SOURCE_EXPIRED: 409,
  LOOKS_LIKE_PATIENT_TEXT: 422,
  ALREADY_PUBLISHED: 409,
};

export async function GET(request: NextRequest) {
  return withAuth(async (user: AuthenticatedUser) => {
    if (!user.shopId) {
      return NextResponse.json({ error: 'TENANT_REQUIRED' }, { status: 403 });
    }
    if (!user.role || !STAFF_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const proposals = await listPendingProposals(prisma, { shopId: user.shopId });

    return NextResponse.json({
      proposals,
      // Para que el panel pueda decir *por qué* un botón está deshabilitado en vez de
      // mostrarlo gris sin explicación.
      canPublish: PUBLISHER_ROLES.includes(user.role),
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
    if (
      !body ||
      typeof body.action !== 'string' ||
      typeof body.proposalId !== 'string'
    ) {
      return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400 });
    }

    // El `shopId` sale de la sesión, nunca del cuerpo: conocer el id de una propuesta
    // ajena no puede bastar para tocarla. La comprobación la repite cada función del
    // módulo, que filtra por `shopId` en la lectura.
    const ctx = { shopId: user.shopId, actorId: user.id };

    if (body.action === 'draft') {
      if (typeof body.answer !== 'string' || typeof body.source !== 'string') {
        return NextResponse.json({ error: 'ANSWER_AND_SOURCE_REQUIRED' }, { status: 400 });
      }

      // Una caducidad ilegible se trata como ausente, no como «hoy»: convertir un dato
      // malformado en una fecha pasada bloquearía la publicación sin decir por qué.
      const expira =
        typeof body.sourceExpiresAt === 'string'
          ? new Date(body.sourceExpiresAt)
          : null;

      const result = await draftProposal(prisma, ctx, body.proposalId, {
        answer: body.answer,
        source: body.source,
        sourceExpiresAt: expira && !Number.isNaN(expira.getTime()) ? expira : null,
      });

      if (!result.ok) {
        return NextResponse.json(
          { error: result.code, detail: result.detail },
          { status: STATUS_BY_CODE[result.code] ?? 400 },
        );
      }
      return NextResponse.json(result);
    }

    if (body.action === 'publish' || body.action === 'rollback') {
      if (!PUBLISHER_ROLES.includes(user.role)) {
        return NextResponse.json(
          {
            error: 'FORBIDDEN',
            detail:
              'Publicar cambia lo que el asistente responde a todos los pacientes de la ' +
              'clínica. Requiere una persona con permiso de administración.',
          },
          { status: 403 },
        );
      }

      const result =
        body.action === 'publish'
          ? await publishProposal(prisma, ctx, body.proposalId)
          : await rollbackProposal(prisma, ctx, body.proposalId);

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
