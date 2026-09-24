/**
 * Solicitudes de derechos de datos (T19, PRIV-02).
 *
 * Qué había antes: `/api/facebook/data-deletion` validaba la firma, registraba el id en
 * consola —su comentario lo decía: «we log and confirm deletion»— y devolvía un código
 * aleatorio que no se guardaba. El endpoint de estado respondía `processed` a **cualquier**
 * código, incluido uno inventado.
 *
 * Así que ante una solicitud de supresión se afirmaba que los datos estaban borrados, sin
 * borrarlos y sin forma de comprobarlo. La matriz lo prohíbe en PRIV-02: «Pendiente real;
 * jamás `processed` ficticio».
 *
 * Regla de este módulo: **el estado refleja trabajo real**. `completed` solo se alcanza
 * llamando explícitamente a `completeDeletionRequest` tras ejecutar el borrado, y queda
 * registrado cuántos registros se eliminaron.
 *
 * Caso habitual y honesto: IAEVA **no almacena el user_id de Facebook**, así que casi
 * nunca puede vincular la solicitud con datos propios. Eso es `pending_review` —requiere
 * que una persona lo revise—, no «borrado completado».
 */

import type { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';

export type PrivacyRequestStatus =
  | 'received'
  | 'pending_review'
  | 'processing'
  | 'completed'
  | 'rejected';

export interface RecordDeletionInput {
  /** meta | direct | support */
  provider: string;
  /** Identificador del proveedor. No es un dato propio de IAEVA. */
  externalUserId: string;
}

export interface RecordDeletionResult {
  confirmationCode: string;
  status: PrivacyRequestStatus;
}

/**
 * Registra una solicitud de borrado.
 *
 * Idempotente: el proveedor puede reenviar la notificación, y dos filas darían dos códigos
 * válidos para la misma persona y un recuento falso de solicitudes.
 *
 * El estado inicial es `pending_review` a propósito, no `received`: sin capacidad de
 * vincular el identificador externo con datos propios, la solicitud **necesita revisión
 * humana**. Marcarla de otro modo sería prometer un trabajo automático que no existe.
 */
export async function recordDeletionRequest(
  prisma: PrismaClient,
  input: RecordDeletionInput,
): Promise<RecordDeletionResult> {
  const existing = await prisma.privacyRequest.findFirst({
    where: { provider: input.provider, externalUserId: input.externalUserId },
    select: { confirmationCode: true, status: true },
  });

  if (existing) {
    return {
      confirmationCode: existing.confirmationCode,
      status: existing.status as PrivacyRequestStatus,
    };
  }

  // 32 caracteres hexadecimales: impredecible, y no deriva del identificador de la
  // persona (no debe poder reconstruirse a partir de él).
  const confirmationCode = randomBytes(16).toString('hex');

  const created = await prisma.privacyRequest.create({
    data: {
      provider: input.provider,
      externalUserId: input.externalUserId,
      confirmationCode,
      status: 'pending_review',
    },
    select: { confirmationCode: true, status: true },
  });

  return {
    confirmationCode: created.confirmationCode,
    status: created.status as PrivacyRequestStatus,
  };
}

export interface DeletionStatus {
  status: PrivacyRequestStatus;
  createdAt: Date;
  completedAt: Date | null;
  deletedRecords: number | null;
}

/**
 * Consulta el estado de una solicitud por su código público.
 *
 * Devuelve `null` si el código no existe. Antes se respondía «processed» a cualquier
 * cadena, de modo que bastaba inventarse un código para recibir una confirmación de
 * borrado.
 *
 * **No devuelve el identificador externo**: el código es público y la respuesta no debe
 * revelar a quién pertenece la solicitud.
 */
export async function getDeletionRequestStatus(
  prisma: PrismaClient,
  confirmationCode: string,
): Promise<DeletionStatus | null> {
  if (!confirmationCode) return null;

  const row = await prisma.privacyRequest.findFirst({
    where: { confirmationCode },
    select: {
      status: true,
      createdAt: true,
      completedAt: true,
      deletedRecords: true,
    },
  });

  if (!row) return null;

  return {
    status: row.status as PrivacyRequestStatus,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
    deletedRecords: row.deletedRecords,
  };
}

/**
 * Marca una solicitud como completada.
 *
 * Solo debe llamarse **después** de ejecutar el borrado. Exige el número de registros
 * eliminados para que quede constancia de qué se hizo: un `completed` sin cifra no permite
 * responder ante una reclamación posterior.
 */
export async function completeDeletionRequest(
  prisma: PrismaClient,
  confirmationCode: string,
  result: { deletedRecords: number; notes?: string },
): Promise<void> {
  await prisma.privacyRequest.updateMany({
    where: { confirmationCode },
    data: {
      status: 'completed',
      completedAt: new Date(),
      deletedRecords: result.deletedRecords,
      notes: result.notes?.slice(0, 500) ?? null,
    },
  });
}

/** Marca una solicitud como rechazada, con motivo. */
export async function rejectDeletionRequest(
  prisma: PrismaClient,
  confirmationCode: string,
  reason: string,
): Promise<void> {
  await prisma.privacyRequest.updateMany({
    where: { confirmationCode },
    data: { status: 'rejected', notes: reason.slice(0, 500) },
  });
}
