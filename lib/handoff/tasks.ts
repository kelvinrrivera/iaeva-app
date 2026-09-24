/**
 * Traspaso humano con aceptación y continuidad (T37).
 *
 * El punto entero de esta tarea es una distinción que casi todos los sistemas de aviso se
 * saltan: **emitir una alerta no es atender**. El plan lo exige literalmente —«probar
 * solicitud, asignación, aceptación y resolución como estados distintos; una alerta
 * emitida no cuenta como atención aceptada»— y la razón es concreta:
 *
 * Si `assigned` contara como atención, el panel mostraría el caso en verde, la
 * automatización se detendría, y el paciente esperaría a una persona que quizá nunca abrió
 * la notificación. El silencio se parecería demasiado a que alguien está en ello. Por eso
 * `accepted` requiere un acto afirmativo de una persona, y solo entonces hay responsable.
 *
 * Estados:
 *
 *   requested ──► assigned ──► accepted ──► resolved
 *       │             │            │
 *       └─────────────┴────────────┴──► cancelled
 *
 * `requested → accepted` directo es válido: quien mira la bandeja y lo toma sin que nadie
 * se lo asignara. Lo que no existe es `accepted` sin `acceptedById`, y la base de datos lo
 * impide con un CHECK, no solo este módulo.
 *
 * ## Concurrencia
 *
 * Aceptar es compare-and-swap sobre `(id, shopId, revision)`, igual que reclamar un caso
 * en `lib/cases/service.ts`. Dos personas pulsando «lo atiendo» a la vez producen una
 * aceptación y un conflicto, no dos responsables que se pisan.
 *
 * ## Lo que este módulo no hace
 *
 * No prioriza por salud del paciente ni por valor económico: la urgencia sale del
 * vencimiento, que es administrativo. No genera contenido clínico. No decide quién puede
 * aceptar —eso es autorización, y vive en la ruta.
 */

import type { PrismaClient } from '@prisma/client';

export type HandoffStatus =
  | 'requested'
  | 'assigned'
  | 'accepted'
  | 'resolved'
  | 'cancelled';

export interface HandoffContext {
  shopId: string;
  actorId: string;
}

export type HandoffResult =
  | { kind: 'applied'; revision: number; status: HandoffStatus }
  | { kind: 'already_applied'; revision: number; status: HandoffStatus }
  | { kind: 'conflict'; revision: number };

export interface RequestHandoffInput {
  caseId?: string | null;
  conversationId?: string | null;
  clientId?: string | null;
  reasonCode?: string;
  /** Plazo antes de escalar si nadie acepta. */
  dueAt?: Date | null;
}

/**
 * Solicita un traspaso.
 *
 * Nace en `requested`, sin responsable. Nadie está atendiendo todavía, y el estado lo dice.
 */
export async function requestHandoff(
  prisma: PrismaClient,
  ctx: { shopId: string },
  input: RequestHandoffInput,
): Promise<{ id: string; revision: number; status: HandoffStatus }> {
  const created = await prisma.handoffTask.create({
    data: {
      shopId: ctx.shopId,
      caseId: input.caseId ?? null,
      conversationId: input.conversationId ?? null,
      clientId: input.clientId ?? null,
      status: 'requested',
      reasonCode: input.reasonCode ?? null,
      dueAt: input.dueAt ?? null,
      revision: 0,
    },
    select: { id: true, revision: true, status: true },
  });

  return { ...created, status: created.status as HandoffStatus };
}

/**
 * Dirige la alerta a alguien.
 *
 * **No** es atención: `assigned` significa que se emitió un aviso, nada más. La
 * automatización sigue su curso hasta que haya aceptación; detenerla aquí dejaría al
 * paciente sin bot y sin persona.
 */
export async function assignHandoff(
  prisma: PrismaClient,
  ctx: HandoffContext,
  ref: { taskId: string; expectedRevision: number; assigneeId: string },
): Promise<HandoffResult> {
  const updated = await prisma.handoffTask.updateMany({
    where: {
      id: ref.taskId,
      shopId: ctx.shopId,
      revision: ref.expectedRevision,
      // Reasignar una tarea ya aceptada quitaría el caso a quien lo está atendiendo.
      status: { in: ['requested', 'assigned'] },
    },
    data: {
      status: 'assigned',
      assigneeId: ref.assigneeId,
      assignedAt: new Date(),
      revision: { increment: 1 },
    },
  });

  if (updated.count === 1) {
    return { kind: 'applied', revision: ref.expectedRevision + 1, status: 'assigned' };
  }

  return describeFailure(prisma, ctx, ref.taskId, (current) =>
    current.status === 'assigned' && current.assigneeId === ref.assigneeId
      ? { kind: 'already_applied', revision: current.revision, status: 'assigned' }
      : null,
  );
}

/**
 * Una persona confirma que atiende.
 *
 * Esto —y solo esto— detiene la automatización. Compare-and-swap: de veinte personas
 * pulsando a la vez, gana una.
 */
export async function acceptHandoff(
  prisma: PrismaClient,
  ctx: HandoffContext,
  ref: { taskId: string; expectedRevision: number },
): Promise<HandoffResult> {
  const now = new Date();

  const updated = await prisma.handoffTask.updateMany({
    where: {
      id: ref.taskId,
      shopId: ctx.shopId,
      revision: ref.expectedRevision,
      status: { in: ['requested', 'assigned'] },
    },
    data: {
      status: 'accepted',
      acceptedById: ctx.actorId,
      acceptedAt: now,
      revision: { increment: 1 },
    },
  });

  if (updated.count === 1) {
    return { kind: 'applied', revision: ref.expectedRevision + 1, status: 'accepted' };
  }

  return describeFailure(prisma, ctx, ref.taskId, (current) =>
    // Doble clic de la misma persona: no es un cambio, pero tampoco un error que mostrar.
    current.status === 'accepted' && current.acceptedById === ctx.actorId
      ? { kind: 'already_applied', revision: current.revision, status: 'accepted' }
      : null,
  );
}

/** Cierra el traspaso. Exige la revisión vigente. */
export async function resolveHandoff(
  prisma: PrismaClient,
  ctx: HandoffContext,
  ref: { taskId: string; expectedRevision: number },
): Promise<HandoffResult> {
  const updated = await prisma.handoffTask.updateMany({
    where: {
      id: ref.taskId,
      shopId: ctx.shopId,
      revision: ref.expectedRevision,
      status: { in: ['requested', 'assigned', 'accepted'] },
    },
    data: { status: 'resolved', resolvedAt: new Date(), revision: { increment: 1 } },
  });

  if (updated.count === 1) {
    return { kind: 'applied', revision: ref.expectedRevision + 1, status: 'resolved' };
  }

  return describeFailure(prisma, ctx, ref.taskId, (current) =>
    current.status === 'resolved'
      ? { kind: 'already_applied', revision: current.revision, status: 'resolved' }
      : null,
  );
}

/**
 * Explica por qué no se aplicó un cambio, sin revelar tareas de otro tenant.
 *
 * La consulta filtra por `shopId`: quien conoce el id de una tarea ajena recibe el mismo
 * `conflict` que quien llegó tarde, y no aprende que la tarea existe.
 */
async function describeFailure(
  prisma: PrismaClient,
  ctx: { shopId: string },
  taskId: string,
  idempotent: (current: {
    status: string;
    revision: number;
    assigneeId: string | null;
    acceptedById: string | null;
  }) => HandoffResult | null,
): Promise<HandoffResult> {
  const current = await prisma.handoffTask.findFirst({
    where: { id: taskId, shopId: ctx.shopId },
    select: { status: true, revision: true, assigneeId: true, acceptedById: true },
  });

  if (!current) return { kind: 'conflict', revision: -1 };

  return idempotent(current) ?? { kind: 'conflict', revision: current.revision };
}

/**
 * ¿Hay alguien atendiendo de verdad esta conversación?
 *
 * Esta es la función que conecta T37 con el control BOT/HUMAN de
 * `lib/whatsapp/handoff-control.ts`. Devuelve `true` **solo** con una aceptación: una
 * alerta pendiente no detiene al bot, porque si lo hiciera y nadie mirase el aviso, el
 * paciente se quedaría sin respuesta de nadie.
 */
export async function hasAcceptedHandoff(
  prisma: PrismaClient,
  ctx: { shopId: string },
  conversationId: string,
): Promise<boolean> {
  const count = await prisma.handoffTask.count({
    where: { shopId: ctx.shopId, conversationId, status: 'accepted' },
  });
  return count > 0;
}

export interface PendingHandoff {
  id: string;
  status: HandoffStatus;
  reasonCode: string | null;
  assigneeId: string | null;
  acceptedById: string | null;
  dueAt: Date | null;
  escalationCount: number;
  revision: number;
  createdAt: Date;
  /** Minutos desde la solicitud hasta ahora (o hasta la aceptación, si la hubo). */
  minutesWaiting: number;
  /** Venció el plazo sin que nadie aceptara. */
  overdue: boolean;
}

/**
 * Traspasos sin resolver.
 *
 * `overdue` mira la aceptación, no la asignación: una tarea asignada hace dos horas que
 * nadie ha aceptado está vencida, aunque la alerta se emitiera puntualmente.
 */
export async function listOpenHandoffs(
  prisma: PrismaClient,
  ctx: { shopId: string },
  opts: { now?: Date; limit?: number } = {},
): Promise<PendingHandoff[]> {
  const now = opts.now ?? new Date();

  const rows = await prisma.handoffTask.findMany({
    where: { shopId: ctx.shopId, status: { in: ['requested', 'assigned', 'accepted'] } },
    orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
    take: Math.min(opts.limit ?? 50, 200),
  });

  return rows.map((r) => ({
    id: r.id,
    status: r.status as HandoffStatus,
    reasonCode: r.reasonCode,
    assigneeId: r.assigneeId,
    acceptedById: r.acceptedById,
    dueAt: r.dueAt,
    escalationCount: r.escalationCount,
    revision: r.revision,
    createdAt: r.createdAt,
    minutesWaiting: Math.floor(
      ((r.acceptedAt ?? now).getTime() - r.createdAt.getTime()) / 60_000,
    ),
    overdue:
      r.status !== 'accepted' && r.dueAt !== null && r.dueAt.getTime() < now.getTime(),
  }));
}

/**
 * Traspasos vencidos sin aceptar, para escalar.
 *
 * Devuelve las filas, no envía nada: el transporte lo decide quien llame, que es quien
 * sabe si el destinatario está disponible y si estamos dentro del horario autorizado.
 */
export async function findEscalatable(
  prisma: PrismaClient,
  ctx: { shopId: string },
  opts: { now?: Date; limit?: number } = {},
): Promise<PendingHandoff[]> {
  const now = opts.now ?? new Date();
  const open = await listOpenHandoffs(prisma, ctx, { now, limit: opts.limit });
  return open.filter((h) => h.overdue);
}

/**
 * Registra que se escaló, para no repetir el aviso en cada ciclo del worker.
 *
 * Compare-and-swap también aquí: dos ciclos solapados del cron no deben contar dos
 * escalados del mismo vencimiento.
 */
export async function markEscalated(
  prisma: PrismaClient,
  ctx: { shopId: string },
  ref: { taskId: string; expectedRevision: number; nextDueAt: Date | null },
): Promise<HandoffResult> {
  const updated = await prisma.handoffTask.updateMany({
    where: {
      id: ref.taskId,
      shopId: ctx.shopId,
      revision: ref.expectedRevision,
      status: { in: ['requested', 'assigned'] },
    },
    data: {
      escalationCount: { increment: 1 },
      dueAt: ref.nextDueAt,
      revision: { increment: 1 },
    },
  });

  if (updated.count === 1) {
    const status = await prisma.handoffTask.findFirst({
      where: { id: ref.taskId, shopId: ctx.shopId },
      select: { status: true },
    });
    return {
      kind: 'applied',
      revision: ref.expectedRevision + 1,
      status: (status?.status ?? 'requested') as HandoffStatus,
    };
  }

  return describeFailure(prisma, ctx, ref.taskId, () => null);
}
