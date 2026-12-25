/**
 * Traspaso humano de un caso administrativo (T37).
 *
 *   POST   /api/cases/:id/handoff   → solicitar, asignar, aceptar o resolver
 *   GET    /api/cases/:id/handoff   → estado del traspaso y resumen para quien atiende
 *
 * ## La autorización vive aquí, no en el servicio
 *
 * `lib/handoff/tasks.ts` aplica aislamiento por `shopId` y concurrencia, pero no decide
 * **quién** puede aceptar: eso depende de la sesión, y una función de dominio que recibiera
 * un rol como argumento invitaría a que alguien le pasara el rol equivocado. La ruta
 * resuelve la identidad y el servicio aplica la regla.
 *
 * ## Falla cerrado
 *
 * `AuthenticatedUser.shopId` es opcional en el tipo. Una sesión sin tenant resuelto no se
 * interpreta como «cualquier tenant»: se rechaza. El fallo silencioso aquí sería operar
 * sobre la clínica equivocada.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { Role } from '@prisma/client';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import {
  requestHandoff,
  assignHandoff,
  acceptHandoff,
  resolveHandoff,
  type HandoffResult,
} from '@/lib/handoff/tasks';
import { canAccessConversation } from '@/lib/inbox/permissions';
import { clientScope, ownProfessionalIds } from '@/lib/auth/scope';
import { buildBriefing, type BriefingRole } from '@/lib/handoff/briefing';

/** Traduce el rol del tenant al alcance de visibilidad del resumen. */
function briefingRoleFor(role: Role | null | undefined): BriefingRole {
  switch (role) {
    case 'SUPER_ADMIN':
    case 'ORG_ADMIN':
      return 'owner';
    case 'PROFESSIONAL':
      return 'professional';
    default:
      // TEAM_LEADER y cualquier rol nuevo caen en el alcance más acotado. Un rol añadido
      // después no debería heredar visibilidad por descuido.
      return 'reception';
  }
}

/** Roles que pueden intervenir en un traspaso. Un CUSTOMER no gestiona la bandeja. */
const STAFF_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER', 'PROFESSIONAL'];

/** Un profesional solo interviene en los casos de sus pacientes. */
async function canSeeCase(user: AuthenticatedUser, c: { clientId: string | null; conversationId: string | null }): Promise<boolean> {
  const ids = await ownProfessionalIds(prisma, user);
  if (!ids) return true;
  if (c.conversationId && (await canAccessConversation(prisma, user, c.conversationId)).allowed) return true;
  return !!c.clientId && !!(await prisma.client.findFirst({
    where: { id: c.clientId, shopId: user.shopId!, ...clientScope(ids) }, select: { id: true },
  }));
}

function toResponse(result: HandoffResult): NextResponse {
  if (result.kind === 'conflict') {
    // 409: alguien se adelantó, o la revisión enviada ya no es la vigente. El cliente debe
    // releer antes de reintentar; repetir la misma llamada no lo arreglaría.
    return NextResponse.json(
      { error: 'CONFLICT', revision: result.revision },
      { status: 409 },
    );
  }
  return NextResponse.json({
    ok: true,
    idempotent: result.kind === 'already_applied',
    revision: result.revision,
    status: result.status,
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id: caseId } = await params;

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

    // El caso debe pertenecer al tenant. Sin esta comprobación, conocer un id ajeno
    // permitiría abrir un traspaso apuntando a él.
    const owned = await prisma.administrativeCase.findFirst({
      where: { id: caseId, shopId: user.shopId },
      select: { id: true, clientId: true, conversationId: true },
    });
    if (!owned || !(await canSeeCase(user, owned))) {
      // 404 y no 403: quien pregunta por un caso ajeno no debe aprender que existe.
      return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
    }

    if (body.action === 'request') {
      const created = await requestHandoff(prisma, { shopId: user.shopId }, {
        caseId: owned.id,
        clientId: owned.clientId,
        conversationId: owned.conversationId,
        reasonCode: typeof body.reasonCode === 'string' ? body.reasonCode : undefined,
        dueAt: typeof body.dueAt === 'string' ? new Date(body.dueAt) : null,
      });
      return NextResponse.json({ ok: true, ...created }, { status: 201 });
    }

    // El resto de acciones exigen la tarea y la revisión que el cliente leyó.
    const taskId = typeof body.taskId === 'string' ? body.taskId : null;
    const expectedRevision = Number.isInteger(body.expectedRevision)
      ? (body.expectedRevision as number)
      : null;

    if (!taskId || expectedRevision === null) {
      return NextResponse.json(
        { error: 'TASK_AND_REVISION_REQUIRED' },
        { status: 400 },
      );
    }

    switch (body.action) {
      case 'assign': {
        if (typeof body.assigneeId !== 'string') {
          return NextResponse.json({ error: 'ASSIGNEE_REQUIRED' }, { status: 400 });
        }
        return toResponse(
          await assignHandoff(prisma, ctx, {
            taskId, expectedRevision, assigneeId: body.assigneeId,
          }),
        );
      }
      case 'accept':
        // Acto afirmativo: el responsable es quien llama, nunca un id del cuerpo. Aceptar
        // en nombre de otra persona dejaría a alguien marcado como responsable sin saberlo.
        return toResponse(await acceptHandoff(prisma, ctx, { taskId, expectedRevision }));

      case 'resolve':
        return toResponse(await resolveHandoff(prisma, ctx, { taskId, expectedRevision }));

      default:
        return NextResponse.json({ error: 'UNKNOWN_ACTION' }, { status: 400 });
    }
  }, request);
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id: caseId } = await params;

    if (!user.shopId) {
      return NextResponse.json({ error: 'TENANT_REQUIRED' }, { status: 403 });
    }
    if (!user.role || !STAFF_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const owned = await prisma.administrativeCase.findFirst({
      where: { id: caseId, shopId: user.shopId },
      select: { clientId: true, conversationId: true },
    });
    if (!owned || !(await canSeeCase(user, owned))) return NextResponse.json({ tasks: [], briefing: null });

    const tasks = await prisma.handoffTask.findMany({
      where: { shopId: user.shopId, caseId },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true, status: true, reasonCode: true, assigneeId: true,
        acceptedById: true, acceptedAt: true, dueAt: true,
        escalationCount: true, revision: true, createdAt: true,
      },
    });

    if (tasks.length === 0) {
      return NextResponse.json({ tasks: [], briefing: null });
    }

    const briefing = await buildBriefing(
      prisma,
      { shopId: user.shopId, role: briefingRoleFor(user.role) },
      tasks[0].id,
    );

    return NextResponse.json({ tasks, briefing });
  }, request);
}
