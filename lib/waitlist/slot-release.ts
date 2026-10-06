/**
 * Ofrecer un hueco que acaba de liberarse (T39).
 *
 * Es la pieza que faltaba para que la lista de espera sirva de algo. `createOffer`,
 * `selectForSlot` y `cancelOffersForSlot` existían y estaban probados, pero **nada los
 * llamaba desde el flujo real**: cuando un paciente cancelaba, el hueco simplemente
 * quedaba vacío.
 *
 * ## Una oferta, no varias
 *
 * Se ofrece **a una sola persona cada vez**, la primera de la lista ordenada. Ofrecer el
 * mismo hueco a cinco a la vez produciría cuatro decepciones y una carrera por aceptar —
 * y la restricción de la base lo impediría igualmente, generando errores en vez de
 * ofertas.
 *
 * Si esa persona no responde, el TTL la caduca y el ciclo siguiente ofrece a la próxima.
 * Es más lento y es correcto.
 *
 * ## Qué pasa si falla
 *
 * **Nunca bloquea la cancelación.** Quien llama ya canceló la cita; esto es un intento de
 * aprovechar el hueco. Un fallo aquí deja el hueco sin ofrecer, que es exactamente el
 * estado anterior a este módulo — no un estado peor.
 */

import type { PrismaClient } from '@prisma/client';
import { createOffer } from './offers';
import {
  selectForSlot,
  parseWindows,
  type WaitlistCandidate,
  type OpenSlot,
} from './eligibility';

export interface ReleaseContext {
  shopId: string;
}

export type ReleaseOutcome =
  | { offered: true; offerId: string; clientId: string; waitlistEntryId: string }
  | { offered: false; reason: 'no_candidates' | 'slot_occupied' | 'offer_failed' };

/**
 * Convierte un instante a día de la semana y minutos del día **en la zona de la clínica**.
 *
 * Importa: una cita de las 8 de la mañana en Santo Domingo es las 12 UTC, y comparar
 * contra las franjas usando UTC ofrecería huecos a horas que la persona no aceptó.
 */
function slotTimeContext(startTime: Date, timezone: string, now: Date) {
  // `en-US` con `hourCycle: 'h23'` da partes numéricas estables y sin AM/PM.
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  const parts = fmt.formatToParts(startTime);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';

  const DIAS: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };

  return {
    dayOfWeek: DIAS[get('weekday')] ?? startTime.getUTCDay(),
    minutesOfDay: Number(get('hour')) * 60 + Number(get('minute')),
    now,
  };
}

/**
 * Ofrece un hueco liberado a la primera persona elegible de la lista de espera.
 *
 * Devuelve qué pasó, sin lanzar. Quien llama decide si le interesa registrarlo.
 */
export async function offerReleasedSlot(
  prisma: PrismaClient,
  ctx: ReleaseContext,
  slot: OpenSlot,
  opts: { now?: Date; timezone?: string } = {},
): Promise<ReleaseOutcome> {
  const now = opts.now ?? new Date();

  // Un hueco en el pasado no se ofrece. Pasa al cancelar una cita que ya ocurrió.
  if (slot.startTime <= now) {
    return { offered: false, reason: 'slot_occupied' };
  }

  const timezone =
    opts.timezone ??
    (await prisma.shop.findUnique({
      where: { id: ctx.shopId },
      select: { timezone: true },
    }))?.timezone ??
    'America/Santo_Domingo';

  // Candidatos activos del servicio. Se filtra por servicio en la consulta porque es el
  // criterio más selectivo; el resto lo decide `isEligible`, que es puro y está probado.
  const filas = await prisma.waitlistEntry.findMany({
    where: {
      shopId: ctx.shopId,
      serviceId: slot.serviceId,
      status: 'active',
    },
    orderBy: { requestedAt: 'asc' },
    take: 200,
    select: {
      id: true, clientId: true, serviceId: true, professionalId: true,
      locationId: true, minNoticeHours: true, windowsJson: true,
      status: true, expiresAt: true, requestedAt: true,
    },
  });

  if (filas.length === 0) return { offered: false, reason: 'no_candidates' };

  const candidatos: WaitlistCandidate[] = filas.map((f) => {
    const parsed = parseWindows(f.windowsJson);
    return {
      id: f.id,
      clientId: f.clientId,
      serviceId: f.serviceId,
      professionalId: f.professionalId,
      locationId: f.locationId,
      minNoticeHours: f.minNoticeHours,
      // `null` ante JSON ilegible, no `[]`: una lista vacía significa «cualquier hora»,
      // así que un dato corrupto ampliaría las franjas de la persona en vez de
      // respetarlas. `isEligible` trata `null` como no elegible.
      windows: parsed.ok ? parsed.windows : null,
      status: f.status,
      expiresAt: f.expiresAt,
      requestedAt: f.requestedAt,
    };
  });

  const elegibles = selectForSlot(
    candidatos,
    slot,
    slotTimeContext(slot.startTime, timezone, now),
  );

  if (elegibles.length === 0) return { offered: false, reason: 'no_candidates' };

  // Solo la primera. Ver la nota de cabecera.
  const elegida = elegibles[0];

  const r = await createOffer(prisma, ctx, {
    waitlistEntryId: elegida.id,
    clientId: elegida.clientId,
    professionalId: slot.professionalId,
    serviceId: slot.serviceId,
    locationId: slot.locationId,
    startTime: slot.startTime,
    endTime: slot.endTime,
    now,
  });

  if (!r.ok) {
    return {
      offered: false,
      // `SLOT_TAKEN` significa que alguien reservó entre nuestra lectura y el insert.
      reason: r.code === 'SLOT_TAKEN' ? 'slot_occupied' : 'offer_failed',
    };
  }

  return {
    offered: true,
    offerId: r.offerId,
    clientId: elegida.clientId,
    waitlistEntryId: elegida.id,
  };
}
