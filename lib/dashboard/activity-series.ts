import { format } from "date-fns";
import { zonedDate } from "@/lib/time/zoned";

export type ActivityDay = { date: string; appointments: number; messages: number };

/**
 * Agrupa fechas por día (yyyy-MM-dd) y devuelve `days` días seguidos, sin huecos.
 *
 * Con `timeZone`, los días son los de la clínica y `start` es su medianoche; sin él, los
 * del proceso (solo para tests antiguos: en producción el servidor está en UTC).
 */
export function buildActivitySeries(start: Date, days: number, appointments: Date[], messages: Date[], timeZone?: string): ActivityDay[] {
    const dayOf = (t: Date) => (timeZone ? zonedDate(t, timeZone) : format(t, "yyyy-MM-dd"));
    const out: ActivityDay[] = [];
    const index = new Map<string, ActivityDay>();
    for (let i = 0; i < days; i++) {
        // +12 h: el mediodía de cada día, lejos de cualquier cambio de hora.
        const d = timeZone ? new Date(start.getTime() + (i * 24 + 12) * 3_600_000) : new Date(start);
        if (!timeZone) d.setDate(d.getDate() + i);
        const day = { date: dayOf(d), appointments: 0, messages: 0 };
        out.push(day);
        index.set(day.date, day);
    }
    for (const t of appointments) {
        const day = index.get(dayOf(t));
        if (day) day.appointments++;
    }
    for (const t of messages) {
        const day = index.get(dayOf(t));
        if (day) day.messages++;
    }
    return out;
}
