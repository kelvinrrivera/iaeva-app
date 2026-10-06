/**
 * Casos administrativos (T36).
 *
 * Un caso es una gestión pendiente sobre un paciente: una reserva que quedó a medias, una
 * reprogramación sin cerrar, un contacto tras una ausencia registrada.
 *
 * Dos decisiones que vienen del plan:
 *
 * **1. Varios casos por paciente.** «Varios casos por paciente; etapa no global por
 * teléfono». Una persona puede tener a la vez una cita que reprogramar y una pregunta
 * administrativa abierta; tratarlo como un único estado obligaría a cerrar una gestión
 * para atender la otra.
 *
 * **2. Reclamar es compare-and-swap.** El plan exige: «Verificar 20 reclamaciones
 * simultáneas: una gana, el resto recibe conflicto». Sin control de concurrencia, veinte
 * personas pulsando «atender» reciben veinte confirmaciones y dos acaban llamando al mismo
 * paciente.
 *
 * Lo que este módulo **no** hace: puntuar casos por salud o rentabilidad. El plan lo
 * prohíbe expresamente —«sin puntuar salud o rentabilidad»—; la prioridad sale del
 * vencimiento, que es un criterio administrativo.
 */

import type { PrismaClient } from '@prisma/client';
import { recordOutcome } from '@/lib/outcomes/events';

export type CaseType =
  | 'booking_incomplete'
  | 'reschedule_pending'
  | 'no_show_followup'
  | 'admin_question';

export type CaseStatus = 'open' | 'claimed' | 'resolved' | 'cancelled';

export interface CaseContext {
  shopId: string;
  actorId: string;
}

export type MutationResult =
  | { kind: 'applied'; revision: number }
  | { kind: 'already_applied'; revision: number }
  | { kind: 'conflict'; revision: number };

export interface CreateCaseInput {
  clientId?: string | null;
  appointmentId?: string | null;
  conversationId?: string | null;
  type: CaseType;
  nextAction?: string;
  /** Por qué se abrió. Distingue fallo de plantilla de silencio del paciente. */
  reasonCode?: string;
  dueAt?: Date | null;
}

/**
 * Abre un caso.
 *
 * El alta viene de un evento de conversación o de agenda, nunca de una inferencia del
 * modelo sin validar: el plan lo exige («no desde inferencias del LLM sin validación»).
 */
export async function createCase(
  prisma: PrismaClient,
  ctx: CaseContext,
  input: CreateCaseInput,
): Promise<{ id: string; revision: number }> {
  const created = await prisma.administrativeCase.create({
    data: {
      shopId: ctx.shopId,
      clientId: input.clientId ?? null,
      appointmentId: input.appointmentId ?? null,
      conversationId: input.conversationId ?? null,
      type: input.type,
      status: 'open',
      nextAction: input.nextAction ?? null,
      reasonCode: input.reasonCode ?? null,
      dueAt: input.dueAt ?? null,
      revision: 0,
    },
    select: { id: true, revision: true },
  });

  // Evento de resultado (T42): alguien necesitó atención.
  //
  // El caso es el denominador honesto. Un paciente que escribe cinco veces sobre lo mismo
  // abre **un** caso, así que contar casos —y no mensajes— es lo que impide que la tasa
  // de resolución salga mejor de lo que es.
  //
  // DEF-046: se **espera** la escritura, y solo se absorbe el error.
  //
  // Antes esto era `recordOutcome(...).catch(...)` sin `await`. En una función serverless
  // el runtime puede terminar la invocación antes de que la promesa resuelva, así que el
  // evento se perdía en silencio y las métricas salían bajas sin que nada fallara.
  //
  // Un fallo al contabilizar sigue sin impedir que se abra el caso: se ignora el error,
  // no la espera.
  try {
    await recordOutcome(prisma, { shopId: ctx.shopId }, {
      kind: 'request',
      sourceType: 'case',
      sourceId: created.id,
      occurredAt: new Date(),
      // Abrir un caso no cuesta: el coste está en los mensajes que lo originaron y en
      // los que lo resuelvan, imputados en sus propios eventos. Cero **declarado**, que
      // es distinto de desconocido.
      costMinor: 0,
    });
  } catch {
    // El caso ya existe; se pierde la métrica, no la atención.
  }

  return created;
}

/**
 * Reclama un caso para atenderlo.
 *
 * Compare-and-swap sobre `(id, shopId, revision, status)`:
 *
 *  - `shopId` mantiene el aislamiento: conocer el id de un caso de otra clínica no basta;
 *  - `revision` garantiza que solo gana quien leyó el estado que va a cambiar;
 *  - `status: 'open'` impide reclamar uno ya reclamado o resuelto.
 *
 * Devuelve `already_applied` si quien reclama **ya era** el responsable: repetir la acción
 * no es un error, pero tampoco un cambio.
 */
export async function claimCase(
  prisma: PrismaClient,
  ctx: CaseContext,
  ref: { caseId: string; expectedRevision: number },
): Promise<MutationResult> {
  const updated = await prisma.administrativeCase.updateMany({
    where: {
      id: ref.caseId,
      shopId: ctx.shopId,
      revision: ref.expectedRevision,
      status: 'open',
    },
    data: {
      status: 'claimed',
      assigneeId: ctx.actorId,
      revision: { increment: 1 },
    },
  });

  if (updated.count === 1) {
    return { kind: 'applied', revision: ref.expectedRevision + 1 };
  }

  // No se aplicó: averiguar por qué, sin revelar casos de otro tenant.
  const current = await prisma.administrativeCase.findFirst({
    where: { id: ref.caseId, shopId: ctx.shopId },
    select: { revision: true, assigneeId: true, status: true },
  });

  if (!current) return { kind: 'conflict', revision: -1 };

  if (current.status === 'claimed' && current.assigneeId === ctx.actorId) {
    return { kind: 'already_applied', revision: current.revision };
  }

  return { kind: 'conflict', revision: current.revision };
}

/** Resuelve un caso. Exige la revisión vigente, igual que reclamar. */
export async function resolveCase(
  prisma: PrismaClient,
  ctx: CaseContext,
  ref: { caseId: string; expectedRevision: number },
): Promise<MutationResult> {
  const updated = await prisma.administrativeCase.updateMany({
    where: {
      id: ref.caseId,
      shopId: ctx.shopId,
      revision: ref.expectedRevision,
      status: { in: ['open', 'claimed'] },
    },
    data: {
      status: 'resolved',
      resolvedAt: new Date(),
      revision: { increment: 1 },
    },
  });

  if (updated.count === 1) {
    return { kind: 'applied', revision: ref.expectedRevision + 1 };
  }

  const current = await prisma.administrativeCase.findFirst({
    where: { id: ref.caseId, shopId: ctx.shopId },
    select: { revision: true, status: true },
  });

  if (!current) return { kind: 'conflict', revision: -1 };
  if (current.status === 'resolved') {
    return { kind: 'already_applied', revision: current.revision };
  }
  return { kind: 'conflict', revision: current.revision };
}

export interface PendingCase {
  id: string;
  type: string;
  status: string;
  assigneeId: string | null;
  nextAction: string | null;
  reasonCode: string | null;
  dueAt: Date | null;
  revision: number;
  createdAt: Date;
  /** Minutos que lleva pendiente. */
  pendingMinutes: number;
  overdue: boolean;
}

/**
 * Lista los casos pendientes de una clínica.
 *
 * Ordenados por vencimiento: lo más urgente **en términos administrativos** primero. No se
 * puntúa por salud ni por valor económico del paciente.
 */
export async function listPendingCases(
  prisma: PrismaClient,
  ctx: { shopId: string },
  opts: { assigneeId?: string; limit?: number; now?: Date } = {},
): Promise<PendingCase[]> {
  const now = opts.now ?? new Date();

  const rows = await prisma.administrativeCase.findMany({
    where: {
      shopId: ctx.shopId,
      status: { in: ['open', 'claimed'] },
      ...(opts.assigneeId ? { assigneeId: opts.assigneeId } : {}),
    },
    // Los que ya vencieron primero; los sin fecha, al final.
    orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
    take: Math.min(opts.limit ?? 50, 200),
  });

  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    status: r.status,
    assigneeId: r.assigneeId,
    nextAction: r.nextAction,
    reasonCode: r.reasonCode,
    dueAt: r.dueAt,
    revision: r.revision,
    createdAt: r.createdAt,
    pendingMinutes: Math.floor((now.getTime() - r.createdAt.getTime()) / 60_000),
    overdue: r.dueAt !== null && r.dueAt.getTime() < now.getTime(),
  }));
}
