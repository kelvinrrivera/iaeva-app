/**
 * Lógica pura de la agenda: rangos de cada vista y colocación de citas que se solapan.
 * Sin React ni fechas del sistema, para poder probarla.
 */
import {
    addDays,
    addMonths,
    addWeeks,
    endOfMonth,
    endOfWeek,
    startOfDay,
    startOfMonth,
    startOfWeek,
    subDays,
    subMonths,
    subWeeks,
} from "date-fns";

export type CalendarView = "day" | "week" | "month";

/** La semana empieza en lunes, como en las agendas de clínica en español. */
export const WEEK_STARTS_ON = 1 as const;

/** Rango [from, to) que hay que pedir a la API para pintar la vista. */
export function viewRange(view: CalendarView, anchor: Date): { from: Date; to: Date } {
    if (view === "day") {
        const from = startOfDay(anchor);
        return { from, to: addDays(from, 1) };
    }
    if (view === "week") {
        const from = startOfWeek(anchor, { weekStartsOn: WEEK_STARTS_ON });
        return { from, to: addDays(from, 7) };
    }
    // Mes: la rejilla incluye los días de las semanas que asoman de los meses vecinos.
    const from = startOfWeek(startOfMonth(anchor), { weekStartsOn: WEEK_STARTS_ON });
    const to = addDays(endOfWeek(endOfMonth(anchor), { weekStartsOn: WEEK_STARTS_ON }), 1);
    return { from: startOfDay(from), to: startOfDay(to) };
}

export function shiftAnchor(view: CalendarView, anchor: Date, dir: 1 | -1): Date {
    if (view === "day") return dir === 1 ? addDays(anchor, 1) : subDays(anchor, 1);
    if (view === "week") return dir === 1 ? addWeeks(anchor, 1) : subWeeks(anchor, 1);
    return dir === 1 ? addMonths(anchor, 1) : subMonths(anchor, 1);
}

export interface TimedItem {
    id: string;
    start: Date;
    end: Date;
}

export interface PlacedItem<T extends TimedItem> {
    item: T;
    /** Carril dentro del grupo de solapes (0 = el más a la izquierda). */
    lane: number;
    /** Carriles totales del grupo: el ancho de cada cita es 1/lanes. */
    lanes: number;
}

/**
 * Reparte en carriles las citas que se solapan, como Google Calendar: cada grupo de
 * citas encadenadas por solape comparte el ancho de la columna, y cada cita ocupa el
 * primer carril libre. Dos citas que se tocan (una acaba cuando empieza la otra) no
 * se solapan.
 */
export function layoutOverlaps<T extends TimedItem>(items: T[]): PlacedItem<T>[] {
    const sorted = [...items].sort(
        (a, b) => a.start.getTime() - b.start.getTime() || b.end.getTime() - a.end.getTime(),
    );
    const out: PlacedItem<T>[] = [];
    let group: PlacedItem<T>[] = [];
    let laneEnds: number[] = [];
    let groupEnd = -Infinity;

    const closeGroup = () => {
        const lanes = Math.max(1, laneEnds.length);
        for (const p of group) p.lanes = lanes;
        out.push(...group);
        group = [];
        laneEnds = [];
    };

    for (const item of sorted) {
        const s = item.start.getTime();
        const e = Math.max(item.end.getTime(), s + 1);
        if (s >= groupEnd && group.length) closeGroup();
        let lane = laneEnds.findIndex((end) => end <= s);
        if (lane === -1) {
            lane = laneEnds.length;
            laneEnds.push(e);
        } else {
            laneEnds[lane] = e;
        }
        group.push({ item, lane, lanes: 1 });
        groupEnd = group.length === 1 ? e : Math.max(groupEnd, e);
    }
    if (group.length) closeGroup();
    return out;
}

/**
 * Horas visibles de la rejilla: por defecto 7:00–21:00, ampliadas para que ninguna
 * cita quede fuera.
 */
export function visibleHours(items: TimedItem[], base: [number, number] = [7, 21]): [number, number] {
    let [first, last] = base;
    for (const it of items) {
        first = Math.min(first, it.start.getHours());
        const endH = it.end.getHours() + (it.end.getMinutes() > 0 ? 1 : 0);
        // Una cita que acaba a medianoche cuenta hasta las 24.
        last = Math.max(last, endH === 0 && it.end.getTime() > it.start.getTime() ? 24 : endH);
    }
    return [Math.max(0, first), Math.min(24, last)];
}

/** Paleta por profesional: tonos distinguibles y con texto oscuro legible (AA). */
export const PROFESSIONAL_COLORS = [
    { bar: "#0369a1", bg: "#e0f2fe", text: "#0c4a6e" },
    { bar: "#047857", bg: "#d1fae5", text: "#064e3b" },
    { bar: "#b45309", bg: "#fef3c7", text: "#78350f" },
    { bar: "#7c3aed", bg: "#ede9fe", text: "#4c1d95" },
    { bar: "#be185d", bg: "#fce7f3", text: "#831843" },
    { bar: "#0f766e", bg: "#ccfbf1", text: "#134e4a" },
    { bar: "#4d7c0f", bg: "#ecfccb", text: "#365314" },
    { bar: "#c2410c", bg: "#ffedd5", text: "#7c2d12" },
] as const;

export function colorForIndex(i: number) {
    return PROFESSIONAL_COLORS[((i % PROFESSIONAL_COLORS.length) + PROFESSIONAL_COLORS.length) % PROFESSIONAL_COLORS.length];
}

export const STATUS_LABEL: Record<string, string> = {
    SCHEDULED: "Sin confirmar",
    CONFIRMED: "Confirmada",
    IN_PROGRESS: "En curso",
    COMPLETED: "Atendida",
    CANCELLED: "Cancelada",
    NO_SHOW: "No asistió",
};
