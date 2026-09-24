/**
 * Bandeja de eventos entrantes (T15).
 *
 * Problema que resuelve: el webhook de WhatsApp procesaba todo de forma síncrona
 * —descargar audio, transcribir, llamar al LLM, enviar la respuesta— y solo entonces
 * respondía 200, sin registrar el evento ni deduplicar.
 *
 * Meta reintenta la entrega si no recibe 200 dentro de su ventana. Con una transcripción
 * lenta o un modelo tardando, el **mismo mensaje se procesaba varias veces**: respuestas
 * duplicadas al paciente, modelo pagado dos veces y reservas intentadas más de una vez.
 *
 * Contrato:
 *
 *  1. `recordInboundEvent` se llama **antes** de responder 200. El 200 significa
 *     «guardado», no «trabajo en una promesa suelta que quizá termine».
 *  2. La deduplicación la impone un índice único en base de datos, no una consulta previa:
 *     entre el `SELECT` y el `INSERT` cabe el reintento del proveedor.
 *  3. `claimInboundEvent` entrega trabajo con *lease*, de modo que si un trabajador muere
 *     el evento vuelve a estar disponible en lugar de perderse.
 *
 * Semántica **at-least-once**, declarada a propósito: un evento puede procesarse más de
 * una vez si un trabajador muere tras actuar pero antes de marcar. Las acciones con efecto
 * externo deben ser idempotentes por su cuenta — para eso existe `idempotencyKey` en
 * reservas (T10). No se promete exactly-once donde la API del proveedor no lo permite.
 */

import type { PrismaClient } from '@prisma/client';

/** Duración del lease. Debe superar el peor caso de proceso (audio + LLM + envío). */
const LEASE_MS = 2 * 60 * 1000;

/** Máximo de intentos antes de considerar el evento muerto. */
export const MAX_ATTEMPTS = 5;

export interface InboundEventInput {
  provider: 'meta' | 'twilio';
  /** `phone_number_id` de Meta o `AccountSid` de Twilio. Aísla cuentas. */
  providerAccountId: string;
  /** Identificador del proveedor: `wamid…` o `MessageSid`. */
  eventId: string;
  shopId: string;
}

export interface RecordResult {
  id: string;
  duplicate: boolean;
  status: string;
}

/** ¿Es una violación de índice único? */
function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === 'P2002' || e.code === '23505') return true;
  return typeof e.message === 'string' && /unique constraint/i.test(e.message);
}

/**
 * Registra un evento entrante, o lo reconoce como duplicado.
 *
 * Se apoya en el índice único en lugar de comprobar antes de insertar: el reintento del
 * proveedor puede llegar entre la comprobación y la inserción, que es exactamente la
 * carrera que produce el doble procesamiento.
 */
export async function recordInboundEvent(
  prisma: PrismaClient,
  input: InboundEventInput,
): Promise<RecordResult> {
  try {
    const created = await prisma.inboundEvent.create({
      data: {
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        eventId: input.eventId,
        shopId: input.shopId,
        status: 'pending',
      },
      select: { id: true, status: true },
    });
    return { id: created.id, duplicate: false, status: created.status };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;

    const existing = await prisma.inboundEvent.findFirstOrThrow({
      where: {
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        eventId: input.eventId,
        shopId: input.shopId,
      },
      select: { id: true, status: true },
    });
    return { id: existing.id, duplicate: true, status: existing.status };
  }
}

export interface ClaimedEvent {
  id: string;
  provider: string;
  providerAccountId: string;
  eventId: string;
  shopId: string;
  attempts: number;
}

/**
 * Reclama un evento pendiente para procesarlo.
 *
 * Usa `updateMany` condicionado al estado actual (compare-and-swap): si dos trabajadores
 * intentan reclamar el mismo evento, solo uno obtiene `count: 1`. Una consulta seguida de
 * una escritura dejaría una ventana en la que ambos creen haberlo reclamado.
 *
 * Devuelve `null` cuando no hay trabajo disponible.
 */
export async function claimInboundEvent(
  prisma: PrismaClient,
  workerId: string,
  opts: { shopId?: string } = {},
): Promise<ClaimedEvent | null> {
  const now = new Date();

  // Elegible: pendiente, o con lease caducado (el trabajador anterior murió).
  const candidate = await prisma.inboundEvent.findFirst({
    where: {
      ...(opts.shopId ? { shopId: opts.shopId } : {}),
      attempts: { lt: MAX_ATTEMPTS },
      OR: [
        { status: 'pending' },
        { status: 'leased', leaseExpiresAt: { lt: now } },
      ],
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, status: true, leaseExpiresAt: true },
  });

  if (!candidate) return null;

  const claimed = await prisma.inboundEvent.updateMany({
    where: {
      id: candidate.id,
      // Condición de carrera: solo gana quien encuentre el estado tal como lo leyó.
      status: candidate.status,
      ...(candidate.leaseExpiresAt
        ? { leaseExpiresAt: candidate.leaseExpiresAt }
        : {}),
    },
    data: {
      status: 'leased',
      leaseOwner: workerId,
      leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
      attempts: { increment: 1 },
    },
  });

  if (claimed.count === 0) return null;

  const row = await prisma.inboundEvent.findUniqueOrThrow({
    where: { id: candidate.id },
    select: {
      id: true, provider: true, providerAccountId: true,
      eventId: true, shopId: true, attempts: true,
    },
  });

  return row;
}

/** Marca un evento como procesado correctamente. */
export async function completeInboundEvent(
  prisma: PrismaClient,
  id: string,
): Promise<void> {
  await prisma.inboundEvent.update({
    where: { id },
    data: { status: 'processed', processedAt: new Date(), leaseOwner: null, leaseExpiresAt: null },
  });
}

/**
 * Marca un fallo. Agotados los intentos, el evento pasa a `dead` para revisión manual en
 * lugar de reintentarse indefinidamente.
 */
export async function failInboundEvent(
  prisma: PrismaClient,
  id: string,
  error: string,
): Promise<void> {
  const row = await prisma.inboundEvent.findUniqueOrThrow({
    where: { id },
    select: { attempts: true },
  });

  await prisma.inboundEvent.update({
    where: { id },
    data: {
      status: row.attempts >= MAX_ATTEMPTS ? 'dead' : 'pending',
      // El mensaje de error puede venir de un proveedor: se recorta para que un texto
      // largo no infle la tabla.
      lastError: error.slice(0, 500),
      leaseOwner: null,
      leaseExpiresAt: null,
    },
  });
}
