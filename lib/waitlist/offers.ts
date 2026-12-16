/**
 * Ofertas de huecos (T39).
 *
 * Una oferta es un permiso temporal para reservar un hueco concreto. Tres reglas la
 * definen, y las tres vienen del plan:
 *
 *  1. **Una oferta activa por hueco.** Impuesto por un índice parcial único en la base, no
 *     solo aquí: ofrecer el mismo hueco a dos personas a la vez garantiza que una de las
 *     dos reciba un «ya no está disponible» después de haber dicho que sí.
 *  2. **Caduca a los 15 minutos** (default de staging, configurable). Una oferta vencida
 *     **no autoriza reserva**: sin esa regla, un enlace viejo permitiría ocupar un hueco
 *     que ya se ofreció a otra persona.
 *  3. **Aceptar pasa por el servicio de agenda**, con su restricción de solapamiento y su
 *     clave idempotente. Esta capa no inserta citas; delega en `createBooking`.
 *
 * ## Lo que se responde a quien llega tarde
 *
 * El plan lo pide explícitamente: «otras respuestas ofrecen alternativas **sin revelar
 * pacientes**». Quien pierde la carrera recibe que el hueco ya no está disponible y, si
 * las hay, otras horas libres. Nunca que «otra persona lo reservó», ni un nombre, ni una
 * hora de reserva: de ahí se deduce quién está yendo a la clínica y cuándo.
 */

import type { PrismaClient } from '@prisma/client';
import { createBooking } from '@/lib/booking/service';
import { recordOutcome } from '@/lib/outcomes/events';
import { OFFICIAL_MESSAGE_COST_MINOR } from '@/lib/outcomes/costs';

/** Caducidad por defecto. El plan la fija como default de staging configurable. */
export const DEFAULT_OFFER_TTL_MINUTES = 15;

export interface OfferContext {
  shopId: string;
}

export interface CreateOfferInput {
  waitlistEntryId: string;
  clientId: string;
  professionalId: string;
  serviceId: string;
  locationId?: string | null;
  startTime: Date;
  endTime: Date;
  now?: Date;
  ttlMinutes?: number;
}

export type CreateOfferResult =
  | { ok: true; offerId: string; expiresAt: Date; idempotencyKey: string }
  /** Ya hay una oferta viva para ese hueco. No se pisa. */
  | { ok: false; code: 'SLOT_ALREADY_OFFERED' }
  /** El hueco ya está ocupado por una cita. */
  | { ok: false; code: 'SLOT_TAKEN' };

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === 'P2002' || e.code === '23505') return true;
  return typeof e.message === 'string' && /unique constraint/i.test(e.message);
}

/**
 * Crea una oferta para un hueco.
 *
 * La clave idempotente es estable por oferta y se reutiliza al reservar, de modo que un
 * reintento de aceptación no crea una segunda cita.
 */
export async function createOffer(
  prisma: PrismaClient,
  ctx: OfferContext,
  input: CreateOfferInput,
): Promise<CreateOfferResult> {
  const now = input.now ?? new Date();
  const ttl = input.ttlMinutes ?? DEFAULT_OFFER_TTL_MINUTES;
  const expiresAt = new Date(now.getTime() + ttl * 60_000);

  // No se ofrece un hueco que ya tiene cita. La comprobación no sustituye a la
  // restricción de la base al reservar; solo evita ofrecer algo obviamente ocupado.
  const occupied = await prisma.appointment.count({
    where: {
      shopId: ctx.shopId,
      professionalId: input.professionalId,
      startTime: input.startTime,
      status: { notIn: ['CANCELLED', 'NO_SHOW'] },
    },
  });
  if (occupied > 0) return { ok: false, code: 'SLOT_TAKEN' };

  const idempotencyKey = `offer:${input.waitlistEntryId}:${input.startTime.toISOString()}`;

  try {
    const created = await prisma.slotOffer.create({
      data: {
        shopId: ctx.shopId,
        waitlistEntryId: input.waitlistEntryId,
        clientId: input.clientId,
        professionalId: input.professionalId,
        serviceId: input.serviceId,
        locationId: input.locationId ?? null,
        startTime: input.startTime,
        endTime: input.endTime,
        status: 'offered',
        expiresAt,
        idempotencyKey,
        revision: 0,
      },
      select: { id: true, expiresAt: true, idempotencyKey: true },
    });

    // Evento de resultado (T42): el sistema actuó por su cuenta.
    //
    // Una oferta es una **intervención**, no una reserva: el hueco se ofreció, nadie lo
    // ha aceptado todavía. Contarla como reserva convertiría cada intento en un éxito.
    // Esperado, no lanzado al vacío (DEF-046): sin `await` el runtime serverless puede
    // cortar la promesa al terminar la invocación.
    try {
      await recordOutcome(prisma, { shopId: ctx.shopId }, {
        kind: 'intervention',
        sourceType: 'slot_offer',
        sourceId: created.id,
        occurredAt: new Date(),
        costMinor: OFFICIAL_MESSAGE_COST_MINOR,
      });
    } catch {
      // La oferta ya salió; se pierde la métrica, no la oferta.
    }

    return {
      ok: true,
      offerId: created.id,
      expiresAt: created.expiresAt,
      idempotencyKey: created.idempotencyKey,
    };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // El índice parcial impidió una segunda oferta viva del mismo hueco, o la misma
    // oferta ya existía. En ambos casos no se pisa nada.
    return { ok: false, code: 'SLOT_ALREADY_OFFERED' };
  }
}

export interface AlternativeSlot {
  startTime: Date;
  endTime: Date;
  professionalId: string;
}

export type AcceptOfferResult =
  | { ok: true; appointmentId: string; startsAt: Date; endsAt: Date; reused: boolean }
  | {
      ok: false;
      /**
       * Motivos que se pueden mostrar al paciente. Ninguno revela que otra persona
       * reservó, ni cuándo, ni quién.
       */
      code: 'OFFER_EXPIRED' | 'OFFER_NOT_FOUND' | 'SLOT_NO_LONGER_AVAILABLE' | 'OFFER_ALREADY_USED';
      /** Alternativas libres, si las hay. Solo horas: nunca pacientes. */
      alternatives: AlternativeSlot[];
    };

/**
 * Acepta una oferta y crea la cita.
 *
 * Secuencia:
 *
 *   1. reclamar la oferta con compare-and-swap sobre `(id, shopId, revision, status)` —
 *      de veinte aceptaciones simultáneas, solo una pasa de aquí;
 *   2. comprobar la caducidad **con la hora del servidor**, no con la del cliente;
 *   3. delegar en `createBooking`, que tiene la restricción de solapamiento de la base;
 *   4. si la reserva falla, devolver la oferta a `offered` **solo si sigue viva**, para
 *      que un fallo transitorio no queme el turno de esa persona.
 */
export async function acceptOffer(
  prisma: PrismaClient,
  ctx: OfferContext,
  ref: { offerId: string; clientId: string },
  opts: { now?: Date; clientName?: string; clientPhone?: string } = {},
): Promise<AcceptOfferResult> {
  const now = opts.now ?? new Date();

  const offer = await prisma.slotOffer.findFirst({
    where: { id: ref.offerId, shopId: ctx.shopId, clientId: ref.clientId },
  });

  // Filtrado por clientId: una oferta dirigida a otra persona se comporta como
  // inexistente. Decir «no es tuya» confirmaría que existe y para quién.
  // Las ofertas de adelanto mueven una cita existente en lugar de crear otra: las
  // resuelve el motor de llenado de huecos (acceptGapOffer), nunca este camino.
  if (!offer || offer.kind === 'advance') {
    return { ok: false, code: 'OFFER_NOT_FOUND', alternatives: [] };
  }

  if (offer.status === 'accepted') {
    // Reintento de quien ya aceptó: no es un error, pero tampoco una segunda cita.
    if (offer.appointmentId) {
      const appt = await prisma.appointment.findFirst({
        where: { id: offer.appointmentId, shopId: ctx.shopId },
        select: { id: true, startTime: true, endTime: true },
      });
      if (appt) {
        return {
          ok: true, appointmentId: appt.id,
          startsAt: appt.startTime, endsAt: appt.endTime, reused: true,
        };
      }
    }
    return { ok: false, code: 'OFFER_ALREADY_USED', alternatives: [] };
  }

  // La caducidad se evalúa con la hora del servidor. Confiar en el cliente permitiría
  // aceptar una oferta vencida retrasando el reloj del teléfono.
  if (offer.expiresAt.getTime() <= now.getTime()) {
    return {
      ok: false,
      code: 'OFFER_EXPIRED',
      alternatives: await findAlternatives(prisma, ctx, offer, now),
    };
  }

  if (offer.status !== 'offered') {
    return {
      ok: false,
      code: 'SLOT_NO_LONGER_AVAILABLE',
      alternatives: await findAlternatives(prisma, ctx, offer, now),
    };
  }

  // Compare-and-swap: de veinte aceptaciones simultáneas, una sola sigue.
  const claimed = await prisma.slotOffer.updateMany({
    where: {
      id: offer.id, shopId: ctx.shopId,
      revision: offer.revision, status: 'offered',
    },
    // `claiming`, no `accepted`: la cita todavía no existe, y la base exige que toda
    // oferta `accepted` tenga `appointmentId`. Nombrar el estado intermedio evita que una
    // fila afirme una reserva que aún no se ha hecho.
    data: { status: 'claiming', acceptedAt: now, revision: { increment: 1 } },
  });

  if (claimed.count !== 1) {
    return {
      ok: false,
      code: 'SLOT_NO_LONGER_AVAILABLE',
      alternatives: await findAlternatives(prisma, ctx, offer, now),
    };
  }

  const client = await prisma.client.findFirst({
    where: { id: offer.clientId, shopId: ctx.shopId },
    select: { name: true, phoneNumber: true },
  });

  const booking = await createBooking(prisma, { shopId: ctx.shopId }, {
    professionalId: offer.professionalId,
    serviceId: offer.serviceId,
    clientName: opts.clientName ?? client?.name ?? 'Paciente',
    clientPhone: opts.clientPhone ?? client?.phoneNumber ?? '',
    startTime: offer.startTime,
    locationId: offer.locationId ?? undefined,
    // La misma clave que la oferta: un reintento devuelve la cita existente.
    idempotencyKey: offer.idempotencyKey,
    source: 'whatsapp',
  });

  if (!booking.ok) {
    // La reserva falló tras reclamar la oferta. Se devuelve a `offered` para no quemar el
    // turno por un fallo que no es de la persona — pero solo si no ha caducado entretanto:
    // revivir una oferta vencida la haría aceptable fuera de plazo.
    const stillValid = offer.expiresAt.getTime() > now.getTime();
    await prisma.slotOffer.updateMany({
      where: { id: offer.id, shopId: ctx.shopId, status: 'claiming', appointmentId: null },
      data: stillValid
        ? { status: 'offered', acceptedAt: null, revision: { increment: 1 } }
        : { status: 'expired', acceptedAt: null, revision: { increment: 1 } },
    });

    return {
      ok: false,
      code: booking.code === 'SLOT_TAKEN' ? 'SLOT_NO_LONGER_AVAILABLE' : 'SLOT_NO_LONGER_AVAILABLE',
      alternatives: await findAlternatives(prisma, ctx, offer, now),
    };
  }

  await prisma.$transaction([
    // Ahora sí `accepted`: hay cita, y el CHECK de la base lo verifica.
    prisma.slotOffer.updateMany({
      where: { id: offer.id, shopId: ctx.shopId, status: 'claiming' },
      data: { status: 'accepted', appointmentId: booking.appointmentId },
    }),
    // La entrada de la lista queda cubierta: no se le vuelve a ofrecer nada.
    prisma.waitlistEntry.updateMany({
      // Sin entrada (no debería pasar en una oferta de lista de espera) no se toca nada:
      // `id: undefined` en Prisma quitaría el filtro y cubriría todas las entradas activas.
      where: { id: offer.waitlistEntryId ?? '__none__', shopId: ctx.shopId, status: 'active' },
      data: { status: 'fulfilled', fulfilledAt: now, revision: { increment: 1 } },
    }),
  ]);

  return {
    ok: true,
    appointmentId: booking.appointmentId,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    reused: booking.reused,
  };
}

/**
 * Otras horas libres del mismo profesional y servicio.
 *
 * **Solo horas.** Ni nombres, ni cuántas citas hay, ni qué franjas están ocupadas y por
 * quién: de un calendario de ocupación se deduce quién acude a una clínica y cuándo, que
 * en salud es precisamente el dato que no debe filtrarse.
 */
async function findAlternatives(
  prisma: PrismaClient,
  ctx: OfferContext,
  offer: { professionalId: string; serviceId: string; startTime: Date },
  now: Date,
  limit = 3,
): Promise<AlternativeSlot[]> {
  // Se buscan otras ofertas vivas dirigidas a esta misma persona: son huecos que ya se le
  // han ofrecido, así que mostrarlos no revela nada nuevo.
  const own = await prisma.slotOffer.findMany({
    where: {
      shopId: ctx.shopId,
      professionalId: offer.professionalId,
      serviceId: offer.serviceId,
      status: 'offered',
      expiresAt: { gt: now },
      startTime: { gt: now },
      NOT: { startTime: offer.startTime },
    },
    orderBy: { startTime: 'asc' },
    take: limit,
    select: { startTime: true, endTime: true, professionalId: true },
  });

  return own.map((o) => ({
    startTime: o.startTime,
    endTime: o.endTime,
    professionalId: o.professionalId,
  }));
}

/**
 * Cancela las ofertas vivas de un hueco.
 *
 * Se llama cuando el hueco cambia o se cubre por otra vía —una cita creada a mano en
 * recepción, por ejemplo—. Sin esto, alguien aceptaría una oferta de un hueco que ya no
 * existe y recibiría un rechazo después de haber dicho que sí.
 */
export async function cancelOffersForSlot(
  prisma: PrismaClient,
  ctx: OfferContext,
  slot: { professionalId: string; startTime: Date },
  reason: 'slot_changed' | 'slot_filled' | 'entry_cancelled',
): Promise<{ cancelled: number }> {
  const updated = await prisma.slotOffer.updateMany({
    where: {
      shopId: ctx.shopId,
      professionalId: slot.professionalId,
      startTime: slot.startTime,
      status: 'offered',
    },
    data: { status: 'cancelled', cancelReason: reason, revision: { increment: 1 } },
  });

  return { cancelled: updated.count };
}

/**
 * Marca como vencidas las ofertas cuyo plazo pasó.
 *
 * Idempotente: dos ciclos del cron no producen efectos distintos. Liberar el índice
 * parcial es lo que permite ofrecer el hueco a la siguiente persona de la lista.
 */
export async function expireStaleOffers(
  prisma: PrismaClient,
  ctx: OfferContext,
  now: Date = new Date(),
): Promise<{ expired: number }> {
  const updated = await prisma.slotOffer.updateMany({
    where: { shopId: ctx.shopId, status: 'offered', expiresAt: { lte: now } },
    data: { status: 'expired', revision: { increment: 1 } },
  });

  return { expired: updated.count };
}

/** ¿Autoriza esta oferta una reserva ahora mismo? Una vencida, nunca. */
export function offerAuthorises(
  offer: { status: string; expiresAt: Date },
  now: Date,
): boolean {
  return offer.status === 'offered' && offer.expiresAt.getTime() > now.getTime();
}
