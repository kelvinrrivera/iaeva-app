/**
 * Outbox de mensajes salientes (T15).
 *
 * Antes, el envío era una llamada directa al proveedor desde la petición. Si el proceso
 * moría entre la acción de negocio y el envío, el mensaje se perdía **en silencio**: no
 * quedaba constancia de que debía salir.
 *
 * Con este módulo, la intención de enviar se persiste en la **misma transacción** que el
 * negocio: si se confirmó la cita, el aviso existe; si la cita falló, no queda un aviso
 * huérfano prometiendo algo que no ocurrió.
 *
 * Dos decisiones que conviene entender:
 *
 * **1. `unknown` no es `sent`.** Si el proveedor aceptó y se perdió el ACK, el mensaje
 * queda `unknown` y **no se reenvía automáticamente**. Reenviar a ciegas duplicaría el
 * aviso al paciente si el primero sí llegó. El plan lo exige: «marcar `unknown`, conciliar
 * por ID/receipt antes de reenvío; no prometer exactly-once donde la API no lo permite».
 *
 * **2. El backoff es obligatorio.** Reintentar de inmediato contra un proveedor caído solo
 * agrava la situación y consume cuota. Se usa exponencial con *jitter* para que muchos
 * mensajes fallidos no vuelvan a la vez.
 *
 * Lo que este módulo **no** hace: hablar con el proveedor. Eso es el adaptador de T16. Aquí
 * solo se gestiona el estado durable.
 */

import type { PrismaClient, Prisma } from '@prisma/client';

/** Duración del lease de entrega. */
const LEASE_MS = 60 * 1000;

/** Máximo de intentos antes de considerar el mensaje muerto. */
export const MAX_ATTEMPTS = 5;

/** Base del backoff exponencial. */
const BACKOFF_BASE_MS = 30 * 1000;

export type OutboxChannel = 'whatsapp' | 'email' | 'sms';

export interface EnqueueInput {
  shopId: string;
  channel: OutboxChannel;
  recipient: string;
  /** Finalidad, para revalidar consentimiento justo antes de enviar (MSG-03). */
  purpose: string;
  /** Clave estable de este envío. Dos veces la misma clave = un solo mensaje. */
  dedupKey: string;
  payload: Prisma.InputJsonValue;
}

export interface EnqueueResult {
  id: string;
  duplicate: boolean;
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === 'P2002' || e.code === '23505') return true;
  return typeof e.message === 'string' && /unique constraint/i.test(e.message);
}

/**
 * Encola un mensaje.
 *
 * Acepta un cliente de transacción para poder llamarse **dentro** de la transacción de
 * negocio, que es el punto de todo el patrón.
 */
export async function enqueueMessage(
  prisma: PrismaClient,
  input: EnqueueInput,
): Promise<EnqueueResult> {
  try {
    const created = await prisma.outboxMessage.create({
      data: {
        shopId: input.shopId,
        channel: input.channel,
        recipient: input.recipient,
        purpose: input.purpose,
        dedupKey: input.dedupKey,
        payload: input.payload,
        status: 'pending',
        nextAttemptAt: new Date(),
      },
      select: { id: true },
    });
    return { id: created.id, duplicate: false };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;

    const existing = await prisma.outboxMessage.findFirstOrThrow({
      where: { shopId: input.shopId, dedupKey: input.dedupKey },
      select: { id: true },
    });
    return { id: existing.id, duplicate: true };
  }
}

export interface ClaimedMessage {
  id: string;
  shopId: string;
  channel: string;
  recipient: string;
  purpose: string;
  payload: unknown;
  attempts: number;
}

/**
 * Reclama un mensaje listo para enviar.
 *
 * Elegibles: `pending` con `nextAttemptAt` vencido, o `leased` con lease caducado (el
 * worker anterior murió). **Nunca** `unknown`: esos exigen conciliación manual.
 *
 * Compare-and-swap para que dos workers no reclamen el mismo mensaje.
 */
export async function claimOutboxMessage(
  prisma: PrismaClient,
  workerId: string,
  opts: { shopId?: string; id?: string } = {},
): Promise<ClaimedMessage | null> {
  const now = new Date();

  const candidate = await prisma.outboxMessage.findFirst({
    where: {
      ...(opts.shopId ? { shopId: opts.shopId } : {}),
      ...(opts.id ? { id: opts.id } : {}),
      attempts: { lt: MAX_ATTEMPTS },
      OR: [
        // Pedido por su id: se quiere ya, sin depender de que los relojes coincidan.
        opts.id ? { status: 'pending' } : { status: 'pending', nextAttemptAt: { lte: now } },
        { status: 'leased', leaseExpiresAt: { lt: now } },
      ],
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, status: true, leaseExpiresAt: true },
  });

  if (!candidate) return null;

  const claimed = await prisma.outboxMessage.updateMany({
    where: {
      id: candidate.id,
      status: candidate.status,
      ...(candidate.leaseExpiresAt ? { leaseExpiresAt: candidate.leaseExpiresAt } : {}),
    },
    data: {
      status: 'leased',
      leaseOwner: workerId,
      leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
      attempts: { increment: 1 },
    },
  });

  if (claimed.count === 0) return null;

  return prisma.outboxMessage.findUniqueOrThrow({
    where: { id: candidate.id },
    select: {
      id: true, shopId: true, channel: true, recipient: true,
      purpose: true, payload: true, attempts: true,
    },
  });
}

/** Entrega confirmada por el proveedor. */
export async function markSent(
  prisma: PrismaClient,
  id: string,
  providerMessageId: string,
): Promise<void> {
  await prisma.outboxMessage.update({
    where: { id },
    data: {
      status: 'sent',
      providerMessageId,
      sentAt: new Date(),
      leaseOwner: null,
      leaseExpiresAt: null,
    },
  });
}

/**
 * El proveedor pudo haber aceptado el mensaje, pero se perdió la confirmación.
 *
 * **No** se reenvía automáticamente: si el primero llegó, un reenvío duplicaría el aviso
 * al paciente. Queda fuera de la cola de trabajo, a la espera de conciliación por receipt.
 */
export async function markUnknown(
  prisma: PrismaClient,
  id: string,
  reason: string,
): Promise<void> {
  await prisma.outboxMessage.update({
    where: { id },
    data: {
      status: 'unknown',
      lastError: reason.slice(0, 500),
      leaseOwner: null,
      leaseExpiresAt: null,
    },
  });
}

/** Backoff exponencial con jitter, para no reintentar todos a la vez. */
function backoffMs(attempts: number): number {
  const exponential = BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1);
  const capped = Math.min(exponential, 30 * 60 * 1000);
  return capped * (0.5 + Math.random() * 0.5);
}

/**
 * Fallo de entrega. Reprograma con backoff, o marca `dead` si se agotaron los intentos.
 *
 * `dead` no es silencio: exige revisión, y debe generar un aviso operativo (T43).
 */
export async function markFailed(
  prisma: PrismaClient,
  id: string,
  error: string,
): Promise<void> {
  const row = await prisma.outboxMessage.findUniqueOrThrow({
    where: { id },
    select: { attempts: true },
  });

  const exhausted = row.attempts >= MAX_ATTEMPTS;

  await prisma.outboxMessage.update({
    where: { id },
    data: {
      status: exhausted ? 'dead' : 'pending',
      nextAttemptAt: exhausted ? null : new Date(Date.now() + backoffMs(row.attempts)),
      lastError: error.slice(0, 500),
      leaseOwner: null,
      leaseExpiresAt: null,
    },
  });
}

/**
 * Marca un mensaje como bloqueado por política (T15 / MSG-03).
 *
 * Distinto de `markFailed`: un fallo es un problema de transporte que merece reintento; un
 * bloqueo es una **decisión**. Reintentar cinco veces un mensaje cuyo destinatario retiró
 * el permiso no lo arreglaría —el permiso seguiría retirado— y ensuciaría la cola con
 * trabajo que nunca puede salir.
 *
 * Estado terminal `blocked`, con el motivo, para poder responder después a «¿por qué no le
 * llegó?» con algo mejor que «falló».
 */
export async function markBlocked(
  prisma: PrismaClient,
  id: string,
  reason: string,
): Promise<void> {
  await prisma.outboxMessage.update({
    where: { id },
    data: {
      status: 'blocked',
      lastError: `blocked:${reason}`.slice(0, 500),
      leaseOwner: null,
      leaseExpiresAt: null,
      nextAttemptAt: null,
    },
  });
}
