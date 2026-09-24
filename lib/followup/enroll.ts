/**
 * Inscripción en un seguimiento (T38).
 *
 * El alta viene de un evento registrado —una reserva que quedó a medias, una ausencia
 * marcada— y nunca de una inferencia del modelo. Un seguimiento disparado porque el
 * modelo «entendió» que alguien quería reservar contacta a personas que no pidieron nada.
 *
 * ## Idempotencia en la base
 *
 * `@@unique([shopId, caseId, journey])` hace que inscribir dos veces el mismo caso en el
 * mismo recorrido no cree dos inscripciones. Se apoya en la restricción y no en un
 * `findFirst` previo, porque entre la lectura y la escritura caben dos webhooks
 * simultáneos.
 */

import type { PrismaClient } from '@prisma/client';
import {
  getJourneyVersion,
  type FollowupJourney,
  type StopReason,
} from './types';

export interface EnrollInput {
  caseId: string;
  clientId?: string | null;
  conversationId?: string | null;
  journey: FollowupJourney;
  /** Momento del disparo. Por defecto, ahora. */
  now?: Date;
}

export interface EnrollResult {
  id: string;
  duplicate: boolean;
  journeyVersion: string;
  nextContactAt: Date;
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === 'P2002' || e.code === '23505') return true;
  return typeof e.message === 'string' && /unique constraint/i.test(e.message);
}

/**
 * Inscribe un caso en un recorrido.
 *
 * La versión de reglas se congela aquí: si mañana se publica una versión nueva, esta
 * inscripción sigue rigiéndose por la que tenía al nacer. Sin eso no se puede explicar
 * después por qué un mensaje salió cuando salió.
 */
export async function enrollInFollowup(
  prisma: PrismaClient,
  ctx: { shopId: string },
  input: EnrollInput,
): Promise<EnrollResult> {
  const version = getJourneyVersion(input.journey);
  const now = input.now ?? new Date();
  const nextContactAt = new Date(now.getTime() + version.firstDelayHours * 3_600_000);

  try {
    const created = await prisma.followupEnrollment.create({
      data: {
        shopId: ctx.shopId,
        caseId: input.caseId,
        clientId: input.clientId ?? null,
        conversationId: input.conversationId ?? null,
        journey: input.journey,
        journeyVersion: version.version,
        status: 'active',
        contactsSent: 0,
        nextContactAt,
        createdAt: now,
        revision: 0,
      },
      select: { id: true, journeyVersion: true, nextContactAt: true },
    });

    return {
      id: created.id,
      duplicate: false,
      journeyVersion: created.journeyVersion,
      nextContactAt: created.nextContactAt ?? nextContactAt,
    };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;

    const existing = await prisma.followupEnrollment.findFirstOrThrow({
      where: { shopId: ctx.shopId, caseId: input.caseId, journey: input.journey },
      select: { id: true, journeyVersion: true, nextContactAt: true },
    });

    return {
      id: existing.id,
      duplicate: true,
      journeyVersion: existing.journeyVersion,
      nextContactAt: existing.nextContactAt ?? nextContactAt,
    };
  }
}

/**
 * Detiene una inscripción.
 *
 * Compare-and-swap sobre `revision`: si el worker está a punto de enviar con la revisión
 * que leyó, esta parada la invalida y el envío no sale. Es el mecanismo que hace que una
 * baja durante la espera detenga de verdad el mensaje.
 */
export async function stopFollowup(
  prisma: PrismaClient,
  ctx: { shopId: string },
  ref: { enrollmentId: string; expectedRevision?: number },
  reason: StopReason,
): Promise<{ stopped: boolean }> {
  const updated = await prisma.followupEnrollment.updateMany({
    where: {
      id: ref.enrollmentId,
      shopId: ctx.shopId,
      status: 'active',
      ...(ref.expectedRevision !== undefined ? { revision: ref.expectedRevision } : {}),
    },
    data: {
      status: 'stopped',
      stopReason: reason,
      stoppedAt: new Date(),
      nextContactAt: null,
      revision: { increment: 1 },
    },
  });

  return { stopped: updated.count === 1 };
}

/**
 * Detiene los seguimientos de **un caso concreto**.
 *
 * Deliberadamente por caso y no por paciente. El plan avisa del error: «respuesta a otro
 * caso no debe cerrar por error toda gestión del paciente». Quien responde sobre su cita
 * del jueves no ha dicho nada sobre la reserva que dejó a medias la semana pasada, y
 * cerrarla silenciosamente la abandona sin que nadie se entere.
 */
export async function stopFollowupsForCase(
  prisma: PrismaClient,
  ctx: { shopId: string },
  caseId: string,
  reason: StopReason,
): Promise<{ stopped: number }> {
  const updated = await prisma.followupEnrollment.updateMany({
    where: { shopId: ctx.shopId, caseId, status: 'active' },
    data: {
      status: 'stopped',
      stopReason: reason,
      stoppedAt: new Date(),
      nextContactAt: null,
      revision: { increment: 1 },
    },
  });

  return { stopped: updated.count };
}

/**
 * Detiene **todos** los seguimientos de un paciente.
 *
 * Solo para señales que son del paciente entero y no de una gestión: revocación del
 * permiso y borrado de datos. No se usa para una respuesta ni para una reserva, que son
 * específicas de un caso.
 */
export async function stopAllForClient(
  prisma: PrismaClient,
  ctx: { shopId: string },
  clientId: string,
  reason: Extract<StopReason, 'consent_revoked' | 'data_erased'>,
): Promise<{ stopped: number }> {
  const updated = await prisma.followupEnrollment.updateMany({
    where: { shopId: ctx.shopId, clientId, status: 'active' },
    data: {
      status: 'stopped',
      stopReason: reason,
      stoppedAt: new Date(),
      nextContactAt: null,
      revision: { increment: 1 },
    },
  });

  return { stopped: updated.count };
}
