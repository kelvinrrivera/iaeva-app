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

import { Prisma, type PrismaClient } from '@prisma/client';

/** Duración del lease. Debe superar el peor caso de proceso (audio + LLM + envío). */
const LEASE_MS = 2 * 60 * 1000;

/** Máximo de intentos antes de considerar el evento muerto. */
export const MAX_ATTEMPTS = 5;

/**
 * Antigüedad a partir de la cual un mensaje ya no se responde.
 *
 * Contestar horas después, fuera de contexto, confunde más de lo que ayuda: el paciente
 * pudo escribir otra cosa entretanto o llamar a la clínica. Pasado este plazo el evento
 * muere y se avisa a recepción, que decide.
 */
export const MAX_AGE_MS = 30 * 60 * 1000;

export interface InboundEventInput {
  provider: 'meta' | 'twilio';
  /** `phone_number_id` de Meta o `AccountSid` de Twilio. Aísla cuentas. */
  providerAccountId: string;
  /** Identificador del proveedor: `wamid…` o `MessageSid`. */
  eventId: string;
  shopId: string;
  /**
   * Contenido necesario para reprocesar (el `value` del cambio de Meta). Se guarda solo
   * mientras el evento está sin resolver.
   */
  payload?: unknown;
  /**
   * Si se indica, el evento se registra **ya reclamado** por este trabajador.
   *
   * Es lo que usa el webhook, que procesa en la misma petición: si el evento quedara
   * `pending`, el cron podría tomarlo mientras la petición sigue trabajando y el paciente
   * recibiría dos respuestas. Así el cron solo lo ve si el lease caduca — es decir, si la
   * función murió.
   */
  claimFor?: string;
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
    const claim = input.claimFor
      ? {
          status: 'leased',
          leaseOwner: input.claimFor,
          leaseExpiresAt: new Date(Date.now() + LEASE_MS),
          attempts: 1,
        }
      : { status: 'pending' };

    const created = await prisma.inboundEvent.create({
      data: {
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        eventId: input.eventId,
        shopId: input.shopId,
        payload: input.payload === undefined
          ? Prisma.DbNull
          : (input.payload as Prisma.InputJsonValue),
        ...claim,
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
  payload: unknown;
  createdAt: Date;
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
  opts: { shopId?: string; excludeIds?: string[] } = {},
): Promise<ClaimedEvent | null> {
  const now = new Date();

  // Elegible: pendiente, o con lease caducado (el trabajador anterior murió).
  const candidate = await prisma.inboundEvent.findFirst({
    where: {
      ...(opts.shopId ? { shopId: opts.shopId } : {}),
      ...(opts.excludeIds?.length ? { id: { notIn: opts.excludeIds } } : {}),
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
      payload: true, createdAt: true,
    },
  });

  return row;
}

/**
 * Marca un evento como procesado correctamente.
 *
 * Borra el contenido: ya no hace falta para reintentar, y es el mensaje de un paciente.
 */
export async function completeInboundEvent(
  prisma: PrismaClient,
  id: string,
): Promise<void> {
  await prisma.inboundEvent.update({
    where: { id },
    data: {
      status: 'processed',
      processedAt: new Date(),
      leaseOwner: null,
      leaseExpiresAt: null,
      payload: Prisma.DbNull,
    },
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
): Promise<{ dead: boolean }> {
  const row = await prisma.inboundEvent.findUniqueOrThrow({
    where: { id },
    select: { attempts: true },
  });

  const dead = row.attempts >= MAX_ATTEMPTS;

  await prisma.inboundEvent.update({
    where: { id },
    data: {
      status: dead ? 'dead' : 'pending',
      // El mensaje de error puede venir de un proveedor: se recorta para que un texto
      // largo no infle la tabla.
      lastError: error.slice(0, 500),
      leaseOwner: null,
      leaseExpiresAt: null,
      // Un evento muerto no se va a reintentar: su contenido ya no tiene uso.
      ...(dead ? { payload: Prisma.DbNull } : {}),
    },
  });

  return { dead };
}

/** Por qué murió un evento. Lo recibe quien avisa a la clínica. */
export type DeadReason = 'exhausted' | 'expired' | 'no_payload';

export interface DeadEvent {
  id: string;
  shopId: string;
  reason: DeadReason;
}

export interface ProcessQueueOptions {
  workerId: string;
  /** Hace el trabajo. Si lanza, el evento se reintenta hasta agotar intentos. */
  process: (event: ClaimedEvent) => Promise<void>;
  /**
   * Avisa de un evento que no se va a responder. Un mensaje perdido en silencio es
   * justo lo que esta cola existe para evitar: alguien tiene que enterarse.
   */
  onDead: (event: DeadEvent) => Promise<void>;
  /** Máximo de eventos por ciclo. */
  limit?: number;
  /** A partir de este instante no se reclama nada nuevo (presupuesto de la función). */
  deadline?: Date;
  now?: () => Date;
}

export interface ProcessQueueResult {
  processed: number;
  failed: number;
  dead: number;
  expired: number;
}

/** Mata un evento sin pasar por el trabajador y borra su contenido. */
async function killInboundEvent(
  prisma: PrismaClient,
  id: string,
  reason: DeadReason,
): Promise<void> {
  await prisma.inboundEvent.update({
    where: { id },
    data: {
      status: 'dead',
      lastError: reason,
      leaseOwner: null,
      leaseExpiresAt: null,
      payload: Prisma.DbNull,
    },
  });
}

/**
 * Consume la bandeja: recupera los eventos que quedaron a medias y los reprocesa.
 *
 * En el flujo normal el webhook procesa cada mensaje en su propia petición; esto solo ve
 * lo que se quedó colgado (la función murió) o falló con intentos restantes.
 *
 * Orden de trabajo:
 *
 *  1. Lo demasiado viejo muere sin procesarse, con aviso. Se hace con compare-and-swap
 *     sobre el estado leído, para no matar algo que otro trabajador acaba de reclamar.
 *  2. Se reclama de uno en uno con `claimInboundEvent`, que ya resuelve la carrera entre
 *     trabajadores.
 *  3. Un aviso que falla no deshace el resultado del evento: se registra y se sigue.
 */
export async function processInboundQueue(
  prisma: PrismaClient,
  opts: ProcessQueueOptions,
): Promise<ProcessQueueResult> {
  const now = opts.now ?? (() => new Date());
  const limit = opts.limit ?? 25;
  const result: ProcessQueueResult = { processed: 0, failed: 0, dead: 0, expired: 0 };

  const notify = async (event: DeadEvent) => {
    try {
      await opts.onDead(event);
    } catch (error) {
      console.error('[inbox] no se pudo avisar de un evento muerto', {
        id: event.id, shopId: event.shopId, reason: event.reason,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  // 1. Caducados.
  const cutoff = new Date(now().getTime() - MAX_AGE_MS);
  const viejos = await prisma.inboundEvent.findMany({
    where: {
      createdAt: { lt: cutoff },
      OR: [
        { status: 'pending' },
        { status: 'leased', leaseExpiresAt: { lt: now() } },
      ],
    },
    select: { id: true, shopId: true, status: true, leaseExpiresAt: true },
    take: 200,
  });

  for (const v of viejos) {
    const killed = await prisma.inboundEvent.updateMany({
      where: {
        id: v.id,
        status: v.status,
        ...(v.leaseExpiresAt ? { leaseExpiresAt: v.leaseExpiresAt } : {}),
      },
      data: {
        status: 'dead',
        lastError: 'expired',
        leaseOwner: null,
        leaseExpiresAt: null,
        payload: Prisma.DbNull,
      },
    });
    if (killed.count === 1) {
      result.expired += 1;
      await notify({ id: v.id, shopId: v.shopId, reason: 'expired' });
    }
  }

  // 2. Reproceso.
  //
  // Cada evento se intenta **una vez por ciclo**. Un fallo lo devuelve a `pending`, y sin
  // esta exclusión el mismo bucle lo reclamaría al instante: los cinco intentos se
  // gastarían en un segundo contra un proveedor caído, en vez de repartirse entre ciclos.
  const intentados: string[] = [];

  for (let i = 0; i < limit; i++) {
    if (opts.deadline && now() >= opts.deadline) break;

    const event = await claimInboundEvent(prisma, opts.workerId, { excludeIds: intentados });
    if (!event) break;
    intentados.push(event.id);

    if (event.payload === null || event.payload === undefined) {
      // Sin contenido no hay nada que reprocesar: reintentar solo gastaría intentos.
      await killInboundEvent(prisma, event.id, 'no_payload');
      result.dead += 1;
      await notify({ id: event.id, shopId: event.shopId, reason: 'no_payload' });
      continue;
    }

    try {
      await opts.process(event);
      await completeInboundEvent(prisma, event.id);
      result.processed += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const { dead } = await failInboundEvent(prisma, event.id, message);
      if (dead) {
        result.dead += 1;
        await notify({ id: event.id, shopId: event.shopId, reason: 'exhausted' });
      } else {
        result.failed += 1;
      }
    }
  }

  return result;
}
