import { format } from "date-fns";

export type ActivityDay = { date: string; appointments: number; messages: number };

/** Agrupa fechas por día local (yyyy-MM-dd) y devuelve `days` días seguidos, sin huecos. */
export function buildActivitySeries(start: Date, days: number, appointments: Date[], messages: Date[]): ActivityDay[] {
    const out: ActivityDay[] = [];
    const index = new Map<string, ActivityDay>();
    for (let i = 0; i < days; i++) {
        const d = new Date(start);
        d.setDate(d.getDate() + i);
        const day = { date: format(d, "yyyy-MM-dd"), appointments: 0, messages: 0 };
        out.push(day);
        index.set(day.date, day);
    }
    for (const t of appointments) {
        const day = index.get(format(t, "yyyy-MM-dd"));
        if (day) day.appointments++;
    }
    for (const t of messages) {
        const day = index.get(format(t, "yyyy-MM-dd"));
        if (day) day.messages++;
    }
    return out;
}
