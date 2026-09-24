/**
 * Elegibilidad para un hueco (T39).
 *
 * Decide **quién puede recibir la oferta de un hueco y en qué orden**. Es la parte de la
 * lista de espera donde es más fácil hacer daño sin notarlo, así que las reglas están
 * acotadas a propósito.
 *
 * ## El orden es compatibilidad y antigüedad. Nada más.
 *
 * El plan lo fija: «orden transparente: compatibilidad y antigüedad; **no inferir
 * prioridad clínica**». La tentación evidente es ordenar por urgencia aparente —quien
 * escribió «me duele mucho» primero—, y eso sería triaje: una valoración clínica hecha por
 * un sistema administrativo a partir de palabras sueltas, que además premiaría a quien
 * sabe qué escribir para adelantar puesto.
 *
 * Tampoco se ordena por valor económico del paciente, por historial de asistencia ni por
 * plan contratado. Quien lleva más tiempo esperando va antes; entre dos que encajan igual,
 * gana el más antiguo. Es una regla que se puede explicar a quien pregunte por qué no le
 * avisaron, que es la prueba de que un orden es defendible.
 *
 * ## La antelación no se recorta
 *
 * Si alguien pidió avisos con 24 horas de margen, un hueco para dentro de 2 horas no es
 * para esa persona, por muy libre que esté. El plan lo dice: «no reducir la antelación
 * solicitada». Recortarla convertiría una preferencia declarada en una sugerencia que el
 * sistema ignora cuando le conviene llenar el hueco.
 */

/** Franja compatible declarada por la persona. */
export interface TimeWindow {
  /** 0 = domingo … 6 = sábado. */
  dayOfWeek: number;
  /** "HH:MM" en la zona horaria de la clínica. */
  start: string;
  end: string;
}

export interface WaitlistCandidate {
  id: string;
  clientId: string;
  serviceId: string;
  /** Null = acepta cualquier profesional. */
  professionalId: string | null;
  /** Null = acepta cualquier sede. */
  locationId: string | null;
  minNoticeHours: number;
  /**
   * Franjas declaradas, ya parseadas. `null` significa que el dato guardado no se pudo
   * leer, que **no** es lo mismo que una lista vacía: vacía es «cualquier hora», ilegible
   * es «no se sabe qué pidió» y excluye.
   */
  windows: TimeWindow[] | null;
  status: string;
  expiresAt: Date | null;
  requestedAt: Date;
}

/** El hueco que se quiere cubrir. */
export interface OpenSlot {
  professionalId: string;
  serviceId: string;
  locationId: string | null;
  startTime: Date;
  endTime: Date;
}

export type IneligibleReason =
  | 'not_active'
  | 'entry_expired'
  | 'service_mismatch'
  | 'professional_mismatch'
  | 'location_mismatch'
  | 'insufficient_notice'
  | 'outside_windows'
  /// Las franjas guardadas no se pueden leer. No se asume «cualquier hora».
  | 'windows_unreadable';

export type EligibilityResult =
  | { eligible: true }
  | { eligible: false; reason: IneligibleReason };

/** Minutos desde medianoche de una hora "HH:MM". Devuelve null si no es válida. */
function parseHHMM(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/**
 * ¿Cae el hueco dentro de alguna franja declarada?
 *
 * Se compara en la zona horaria de la clínica, que llega ya resuelta en `dayOfWeek` y
 * `minutesOfDay`. Hacer la conversión aquí obligaría a este módulo a conocer la zona y
 * duplicaría una lógica que ya existe.
 */
export function matchesWindows(
  windows: TimeWindow[],
  slotDayOfWeek: number,
  slotMinutesOfDay: number,
  slotDurationMinutes: number,
): boolean {
  // Sin franjas declaradas, cualquier hora vale: la persona no puso restricción.
  if (windows.length === 0) return true;

  const slotEnd = slotMinutesOfDay + slotDurationMinutes;

  return windows.some((w) => {
    if (w.dayOfWeek !== slotDayOfWeek) return false;
    const start = parseHHMM(w.start);
    const end = parseHHMM(w.end);
    // Una franja mal formada no se interpreta a la baja: no encaja. Adivinar podría
    // avisar a alguien a una hora que nunca aceptó.
    if (start === null || end === null || end <= start) return false;
    // La cita entera debe caber: que empiece dentro no basta si termina fuera.
    return slotMinutesOfDay >= start && slotEnd <= end;
  });
}

export interface SlotTimeContext {
  /** Día de la semana del hueco en la zona de la clínica. */
  dayOfWeek: number;
  /** Minutos desde medianoche del inicio, en la zona de la clínica. */
  minutesOfDay: number;
  /** Ahora, para calcular la antelación. */
  now: Date;
}

/**
 * ¿Puede esta persona recibir la oferta de este hueco?
 *
 * Función pura. Devuelve el motivo del rechazo para que el panel pueda explicarlo, pero
 * ese motivo **no se envía al paciente**: saber que existe un hueco que no le corresponde
 * no le sirve de nada y revela actividad de la agenda.
 */
export function isEligible(
  candidate: WaitlistCandidate,
  slot: OpenSlot,
  ctx: SlotTimeContext,
): EligibilityResult {
  if (candidate.status !== 'active') {
    return { eligible: false, reason: 'not_active' };
  }

  if (candidate.expiresAt && candidate.expiresAt.getTime() <= ctx.now.getTime()) {
    return { eligible: false, reason: 'entry_expired' };
  }

  if (candidate.serviceId !== slot.serviceId) {
    return { eligible: false, reason: 'service_mismatch' };
  }

  // Null en la solicitud = acepta cualquiera. Null NO significa «coincide con todo» en el
  // hueco: el hueco siempre tiene profesional concreto.
  if (candidate.professionalId !== null && candidate.professionalId !== slot.professionalId) {
    return { eligible: false, reason: 'professional_mismatch' };
  }

  if (candidate.locationId !== null && candidate.locationId !== slot.locationId) {
    return { eligible: false, reason: 'location_mismatch' };
  }

  // La antelación que pidió es un mínimo, no una sugerencia.
  const noticeHours =
    (slot.startTime.getTime() - ctx.now.getTime()) / 3_600_000;
  if (noticeHours < candidate.minNoticeHours) {
    return { eligible: false, reason: 'insufficient_notice' };
  }

  if (candidate.windows === null) {
    return { eligible: false, reason: 'windows_unreadable' };
  }

  const durationMinutes =
    (slot.endTime.getTime() - slot.startTime.getTime()) / 60_000;

  if (!matchesWindows(candidate.windows, ctx.dayOfWeek, ctx.minutesOfDay, durationMinutes)) {
    return { eligible: false, reason: 'outside_windows' };
  }

  return { eligible: true };
}

/**
 * Ordena los candidatos elegibles.
 *
 * **Antigüedad de la solicitud, y nada más.** Ni urgencia aparente, ni plan contratado, ni
 * historial de asistencia. Con empate exacto se desempata por `id`, que es estable: sin
 * desempate determinista, dos ejecuciones del mismo cálculo podrían ofrecer el hueco a
 * personas distintas y nadie podría explicar por qué.
 */
export function rankCandidates(candidates: WaitlistCandidate[]): WaitlistCandidate[] {
  return [...candidates].sort((a, b) => {
    const diff = a.requestedAt.getTime() - b.requestedAt.getTime();
    if (diff !== 0) return diff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * Selecciona a quién ofrecer el hueco.
 *
 * Devuelve la lista completa ordenada, no solo el primero: si la primera persona no
 * responde antes de que caduque su oferta, la siguiente ya está determinada, y lo está por
 * la misma regla.
 */
export function selectForSlot(
  candidates: WaitlistCandidate[],
  slot: OpenSlot,
  ctx: SlotTimeContext,
): WaitlistCandidate[] {
  const eligible = candidates.filter((c) => isEligible(c, slot, ctx).eligible);
  return rankCandidates(eligible);
}

/**
 * Parsea las franjas guardadas.
 *
 * ## Por qué esto no devuelve `[]` ante un dato ilegible
 *
 * `matchesWindows([])` significa «sin restricción: cualquier hora vale». Si un JSON
 * corrupto se tradujera a `[]`, un dato dañado **ampliaría** las franjas de la persona en
 * vez de respetarlas, y acabaría recibiendo un aviso a una hora que nunca aceptó. Es un
 * fallo abierto, y del tipo silencioso: nadie lo nota hasta que alguien recibe un mensaje
 * a las siete de la mañana.
 *
 * Así que se distingue: `ok: false` es «no se puede leer lo que pidió», y quien llama debe
 * tratarlo como no elegible, no como sin restricción.
 */
export type ParsedWindows =
  | { ok: true; windows: TimeWindow[] }
  | { ok: false };

export function parseWindows(json: string): ParsedWindows {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false };
  }

  if (!Array.isArray(parsed)) return { ok: false };

  const windows: TimeWindow[] = [];
  for (const w of parsed) {
    if (
      typeof w !== 'object' || w === null ||
      typeof (w as TimeWindow).dayOfWeek !== 'number' ||
      typeof (w as TimeWindow).start !== 'string' ||
      typeof (w as TimeWindow).end !== 'string'
    ) {
      // Una entrada mal formada entre otras válidas tampoco se descarta en silencio:
      // descartarla dejaría a la persona con menos restricciones de las que puso.
      return { ok: false };
    }
    windows.push(w as TimeWindow);
  }

  return { ok: true, windows };
}
