/**
 * Agenda de un profesional en Dentalink o Medilink, en casillas.
 *
 * La API da, por día y por hora, qué sillones están libres (`true`). El sillón «7» de
 * Dentalink, «Sobrecupo» en Medilink, es la cita de más que la recepción mete a mano:
 * siempre sale libre, así que se ignora.
 */

/** Minuto del día → sillones libres. Sin casillas, no atiende ese día. */
export type DayCells = Map<number, Set<number>>;
export interface MinuteRange { start: number; end: number }

const OVERBOOK_CHAIR = 7;

export const toMinutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const toHHmm = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Un objeto vacío llega de PHP como `[]`. */
const entries = (v: unknown): [string, unknown][] | null =>
  Array.isArray(v) ? (v.length ? null : []) : v && typeof v === 'object' ? Object.entries(v) : null;

/** `null` si no tiene la forma esperada: tomarlo por «cerrado» bloquearía la agenda entera. */
export function parseDays(data: unknown): Map<string, DayCells> | null {
  const days = entries((data as { fechas?: unknown } | null)?.fechas);
  if (!days) return null;
  const out = new Map<string, DayCells>();
  for (const [date, day] of days) {
    const cells: DayCells = new Map();
    const hours = Array.isArray(day) ? entries(day) : entries((day as { horas?: unknown } | null)?.horas);
    if (!hours || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    for (const [hour, cell] of hours) {
      if (!/^\d{2}:\d{2}/.test(hour)) return null;
      const chairs = entries((cell as { sillones?: unknown } | null)?.sillones) ?? [];
      cells.set(toMinutes(hour), new Set(chairs
        .filter(([id, free]) => free === true && /^\d+$/.test(id) && Number(id) !== OVERBOOK_CHAIR)
        .map(([id]) => Number(id))));
    }
    out.set(date, cells);
  }
  return out;
}

/** Tamaño real de la casilla: la menor distancia entre dos seguidas. */
export function cellMinutes(cells: DayCells, fallback: number): number {
  const keys = [...cells.keys()].sort((a, b) => a - b);
  let min = Infinity;
  for (let i = 1; i < keys.length; i++) min = Math.min(min, keys[i] - keys[i - 1]);
  return Number.isFinite(min) ? min : fallback;
}

export const roundUp = (minutes: number, interval: number): number => Math.ceil(minutes / interval) * interval;

/** Cada cuánto se ofrecen horas: un múltiplo de su casilla, y nunca más fino que 15 min. */
export const offerStep = (interval: number): number => roundUp(15, interval);

/** Lo que ya ocupa la propia cita: al moverla, esa parte cuenta como libre. */
export interface OwnSlot extends MinuteRange { chairId: number | null }

/** Sillón libre durante toda la cita, o `null`. La hora tiene que caer en una casilla. */
export function findChair(cells: DayCells, start: number, minutes: number, interval: number, own?: OwnSlot): number | null {
  const size = cellMinutes(cells, interval);
  let candidates: Set<number> | null = null;
  for (let at = start; at < start + minutes; at += size) {
    const cell = cells.get(at);
    if (!cell) return null;
    const free = new Set<number>(cell);
    if (own?.chairId != null && at >= own.start && at < own.end) free.add(own.chairId);
    candidates = candidates ? new Set<number>([...candidates].filter((c: number) => free.has(c))) : free;
    if (!candidates.size) return null;
  }
  // El mismo sillón que tenía, si puede ser; si no, el primero.
  if (own?.chairId != null && candidates?.has(own.chairId)) return own.chairId;
  return candidates?.size ? Math.min(...candidates) : null;
}

/** Tramos libres del día en algún sillón, fusionados. */
export function freeRanges(cells: DayCells, interval: number): MinuteRange[] {
  const size = cellMinutes(cells, interval);
  const out: MinuteRange[] = [];
  for (const at of [...cells.keys()].sort((a, b) => a - b)) {
    if (!cells.get(at)!.size) continue;
    const last = out.at(-1);
    if (last && last.end >= at) last.end = at + size;
    else out.push({ start: at, end: at + size });
  }
  return out;
}

/** `whole` menos `holes`. */
export function subtract(whole: MinuteRange, holes: MinuteRange[]): MinuteRange[] {
  const out: MinuteRange[] = [];
  let cursor = whole.start;
  for (const h of [...holes].sort((a, b) => a.start - b.start)) {
    if (h.end <= cursor || h.start >= whole.end) continue;
    if (h.start > cursor) out.push({ start: cursor, end: h.start });
    cursor = Math.max(cursor, h.end);
  }
  if (cursor < whole.end) out.push({ start: cursor, end: whole.end });
  return out;
}
