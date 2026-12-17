/**
 * Horas de pared de la clínica ↔ instantes absolutos.
 *
 * El servidor corre en UTC. Un horario «09:00» de una clínica de Santo Domingo son las
 * 13:00 UTC, y de Madrid las 08:00 u 07:00 según la época del año. Mezclar ambas cosas es
 * lo que hacía que el asistente ofreciera como libre una hora ocupada.
 *
 * Sin dependencias: `Intl` resuelve el desfase de cada zona en cada instante, con sus
 * cambios de hora.
 */

/** Desfase de `timeZone` respecto de UTC en `instant`, en minutos (Madrid en verano: +120). */
// Un formateador por zona. Crearlo cuesta mucho más que usarlo, y esta función se llama
// miles de veces al calcular huecos: sin caché, 31 días de disponibilidad tardaban ~14 s
// (E2E-H2).
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export function offsetMinutes(instant: Date, timeZone: string): number {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60000);
}

/**
 * Instante de la hora de pared `minutes` (desde medianoche) del día `date` (YYYY-MM-DD)
 * en `timeZone`.
 */
export function zonedTimeToInstant(date: string, minutes: number, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, 0, 0) + minutes * 60000;
  // Dos pasadas: el desfase en la hora buscada puede diferir del de la estimación si hay
  // cambio de hora entre medias.
  let instant = guess - offsetMinutes(new Date(guess), timeZone) * 60000;
  instant = guess - offsetMinutes(new Date(instant), timeZone) * 60000;
  return new Date(instant);
}

/** «2026-12-15T09:00:00-04:00»: el instante en la hora local de la clínica, con su desfase. */
export function toZonedIso(instant: Date, timeZone: string): string {
  const off = offsetMinutes(instant, timeZone);
  const local = new Date(instant.getTime() + off * 60000);
  const sign = off >= 0 ? '+' : '-';
  const abs = Math.abs(off);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${local.toISOString().slice(0, 19)}${sign}${hh}:${mm}`;
}

/** Día de la semana (0 = domingo) de `date` (YYYY-MM-DD). No depende de la zona del servidor. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Fecha local (YYYY-MM-DD) del instante en la zona de la clínica. */
export function zonedDate(instant: Date, timeZone: string): string {
  return toZonedIso(instant, timeZone).slice(0, 10);
}

/**
 * Lee una fecha-hora que manda un integrador. Con desfase («…-04:00» o «Z») es un instante;
 * sin él, se interpreta como hora local de la clínica. Devuelve `null` si no es válida.
 */
export function parseApiDateTime(value: unknown, timeZone: string): Date | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  const full = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.exec(v);
  if (!full) return null;
  if (full[5]) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const minutes = Number(full[2]) * 60 + Number(full[3]);
  if (Number(full[2]) > 23 || Number(full[3]) > 59) return null;
  const d = zonedTimeToInstant(full[1], minutes, timeZone);
  return Number.isNaN(d.getTime()) ? null : d;
}
