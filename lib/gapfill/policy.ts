/**
 * Reglas puras del llenado de huecos. Sin base de datos: se prueban solas.
 *
 * ## A quién se ofrece un hueco, y en qué orden
 *
 *  1. **Lista de espera**, por antigüedad. Son personas sin cita que pidieron este aviso:
 *     para la clínica es una cita más, no una que se mueve.
 *  2. **Cola de adelanto**: pacientes con una cita posterior que marcaron «avísame si se
 *     libera antes». Primero quien tiene la cita **más lejana**: es quien más gana, y el
 *     hueco que deja libre está lejos, con tiempo de sobra para que lo ocupe otra reserva.
 *
 * Se ofrece **a una persona cada vez**. Ofrecer el mismo hueco a cinco produce cuatro
 * decepciones; y la base de datos solo admite una oferta viva por hueco.
 */

export interface AdvanceCandidate {
  appointmentId: string;
  clientId: string | null;
  phone: string;
  name: string;
  serviceId: string;
  professionalId: string;
  startTime: Date;
  /** Duración + buffer del servicio de esa cita, en minutos. */
  occupiedMinutes: number;
  advanceOptInAt: Date | null;
}

export interface AdvanceRules {
  /** Adelanto mínimo que justifica escribir al paciente. */
  minGainMinutes: number;
}

/**
 * Candidatos de adelanto para un hueco, ya ordenados.
 *
 * `excludeAppointmentIds`: citas a las que ya se ofreció este hueco (rechazaron o dejaron
 * caducar). `busyClientIds`: personas con otra oferta viva — una conversación cada vez.
 */
export function rankAdvanceCandidates(
  candidates: AdvanceCandidate[],
  slot: { startTime: Date; professionalId: string },
  rules: AdvanceRules,
  excludeAppointmentIds: Set<string>,
  busyClientIds: Set<string>,
): AdvanceCandidate[] {
  const minStart = slot.startTime.getTime() + Math.max(0, rules.minGainMinutes) * 60_000;
  return candidates
    .filter((c) =>
      c.professionalId === slot.professionalId
      && c.startTime.getTime() >= minStart
      && !excludeAppointmentIds.has(c.appointmentId)
      && !(c.clientId && busyClientIds.has(c.clientId))
      && c.phone.trim() !== '',
    )
    .sort((a, b) =>
      b.startTime.getTime() - a.startTime.getTime()
      || (a.advanceOptInAt?.getTime() ?? 0) - (b.advanceOptInAt?.getTime() ?? 0)
      || a.appointmentId.localeCompare(b.appointmentId),
    );
}

/**
 * Cuánto se reserva el hueco a cada persona.
 *
 * El plazo de la clínica, acortado si el hueco está cerca: un hueco que empieza en tres
 * horas no puede esperar 30 minutos por cada persona de la cola. Se deja tiempo para que
 * quepan al menos tres turnos antes del margen mínimo, y nunca menos de 10 minutos.
 */
export function offerTtlMinutes(slotStart: Date, now: Date, rules: { ttlMinutes: number; minNoticeMinutes: number }): number {
  const usable = (slotStart.getTime() - now.getTime()) / 60_000 - rules.minNoticeMinutes;
  const byProximity = Math.floor(usable / 3);
  return Math.max(10, Math.min(rules.ttlMinutes, byProximity));
}

/** ¿Todavía tiene sentido ofrecer este hueco? */
export function isTooLate(slotStart: Date, now: Date, minNoticeMinutes: number): boolean {
  return slotStart.getTime() - now.getTime() < Math.max(0, minNoticeMinutes) * 60_000;
}

export type OfferReply = 'yes' | 'no' | null;

const YES = new Set([
  'si', 'sii', 'siii', 'sip', 'claro', 'dale', 'ok', 'okay', 'oki', 'vale', 'va', 'acepto', 'perfecto',
  'de acuerdo', 'adelantar', 'adelantala', 'adelantalo', 'adelantame', 'si adelantar', 'si por favor',
  'si gracias', 'si claro', 'si dale', 'lo quiero', 'la quiero', 'me interesa', 'si me interesa',
  'quiero', 'si quiero', 'reservar', 'si reservar', 'genial', 'excelente', 'listo', 'si lo quiero',
  'si la quiero', 'si adelantala', 'si adelantalo',
]);
const NO = new Set([
  'no', 'nop', 'no gracias', 'no puedo', 'mantener', 'mantengo', 'mantener mi cita', 'no me viene bien',
  'prefiero mi cita', 'prefiero la mia', 'me quedo con la mia', 'dejala', 'dejalo', 'asi esta bien',
  'no me interesa', 'paso', 'no por ahora', 'no mantener', 'no mantener mi cita', 'no mantengo',
  'no la mantengo', 'no quiero', 'no adelantar',
]);

/**
 * Interpreta una respuesta corta a una oferta. `null` si no es claramente sí o no:
 * entonces la conversación sigue con el asistente, que no mueve citas por su cuenta.
 *
 * A propósito estricta: «sí, pero el jueves» no es un sí a este hueco.
 */
export function parseOfferReply(text: string): OfferReply {
  // Un pulgar arriba o abajo sin texto.
  const bare = text.replace(/[\s\ufe0f]|\u{1F3FB}|\u{1F3FC}|\u{1F3FD}|\u{1F3FE}|\u{1F3FF}/gu, '');
  if (bare === '👍') return 'yes';
  if (bare === '👎') return 'no';
  const t = text
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[\p{Extended_Pictographic}‍️]/gu, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t || t.length > 40) return null;
  if (YES.has(t)) return 'yes';
  if (NO.has(t)) return 'no';
  return null;
}

/**
 * Asentimientos genéricos («ok», «perfecto», «listo»…). Valen como «sí» mientras la oferta
 * está viva —es lo último que se le escribió—, pero no como «sí» tardío: horas después,
 * un «perfecto» casi siempre contesta a otra cosa que se habla con el asistente.
 */
const WEAK_YES = new Set(['ok', 'okay', 'oki', 'vale', 'va', 'perfecto', 'genial', 'excelente', 'listo', 'dale', 'claro', 'de acuerdo']);

export function isWeakYes(text: string): boolean {
  const t = text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return WEAK_YES.has(t);
}

/** Payload de los botones de la oferta: `gapfill:yes:<id>` / `gapfill:no:<id>`. */
export function parseOfferPayload(payload: string | null | undefined): { reply: 'yes' | 'no'; offerId: string } | null {
  const m = /^gapfill:(yes|no):([A-Za-z0-9_-]{1,64})$/.exec(payload ?? '');
  return m ? { reply: m[1] as 'yes' | 'no', offerId: m[2] } : null;
}
