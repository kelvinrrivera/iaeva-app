"use client";

import Link from "next/link";

type Day = { date: string; appointments: number; messages: number };

const WEEKDAY = new Intl.DateTimeFormat("es-DO", { weekday: "short" });
const FULL = new Intl.DateTimeFormat("es-DO", { weekday: "long", day: "numeric", month: "long" });

function parse(date: string) {
    const [y, m, d] = date.split("-").map(Number);
    return new Date(y, m - 1, d);
}

/**
 * Citas y mensajes de pacientes de los últimos 7 días. Barras dobles hechas con
 * CSS: sin dependencias y legibles con lector de pantalla (tabla oculta).
 */
export default function ActivityChart({ days, loading }: { days?: Day[]; loading: boolean }) {
    const header = (
        <div className="flex items-start justify-between gap-4 mb-5">
            <div>
                <h3 className="text-base font-bold text-charcoal">Últimos 7 días</h3>
                <p className="text-xs text-gray-500 mt-0.5">Citas agendadas y mensajes que escribieron tus pacientes</p>
            </div>
            <Link href="/dashboard/analytics" className="text-xs font-semibold text-primary hover:underline shrink-0">
                Ver analíticas
            </Link>
        </div>
    );

    if (loading || !days) {
        return (
            <>
                {header}
                <div className="h-48 rounded-xl bg-gray-50 animate-pulse" aria-hidden="true" />
            </>
        );
    }

    const totalApts = days.reduce((s, d) => s + d.appointments, 0);
    const totalMsgs = days.reduce((s, d) => s + d.messages, 0);
    const max = Math.max(1, ...days.map((d) => Math.max(d.appointments, d.messages)));

    return (
        <>
            {header}
            <div className="flex gap-6 mb-4">
                <div>
                    <p className="text-2xl font-black text-charcoal tabular-nums">{totalApts}</p>
                    <p className="text-xs text-gray-500 flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-sm bg-primary" aria-hidden="true" /> Citas
                    </p>
                </div>
                <div>
                    <p className="text-2xl font-black text-charcoal tabular-nums">{totalMsgs}</p>
                    <p className="text-xs text-gray-500 flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-sm bg-emerald-400" aria-hidden="true" /> Mensajes de pacientes
                    </p>
                </div>
            </div>

            {totalApts + totalMsgs === 0 ? (
                <div className="h-40 flex flex-col items-center justify-center text-center rounded-xl bg-gray-50 px-6">
                    <p className="text-sm font-semibold text-gray-600">Aún no hay actividad esta semana</p>
                    <p className="text-xs text-gray-500 mt-1">
                        Cuando tus pacientes escriban por WhatsApp o agendes citas, aparecerán aquí.
                    </p>
                </div>
            ) : (
                <div className="grid grid-cols-7 gap-2 h-40 items-end" aria-hidden="true">
                    {days.map((d, i) => {
                        const isToday = i === days.length - 1;
                        return (
                            <div key={d.date} className="flex flex-col items-center gap-1.5 h-full" title={`${FULL.format(parse(d.date))}: ${d.appointments} citas, ${d.messages} mensajes`}>
                                <div className="flex-1 w-full flex items-end justify-center gap-1">
                                    <div className="w-3 sm:w-4 rounded-t bg-primary" style={{ height: `${(d.appointments / max) * 100}%`, minHeight: d.appointments ? 4 : 0 }} />
                                    <div className="w-3 sm:w-4 rounded-t bg-emerald-400" style={{ height: `${(d.messages / max) * 100}%`, minHeight: d.messages ? 4 : 0 }} />
                                </div>
                                <span className={`text-[11px] capitalize ${isToday ? "font-bold text-charcoal" : "text-gray-400"}`}>
                                    {isToday ? "Hoy" : WEEKDAY.format(parse(d.date)).replace(".", "")}
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}

            <table className="sr-only">
                <caption>Actividad de los últimos 7 días</caption>
                <thead><tr><th>Día</th><th>Citas</th><th>Mensajes de pacientes</th></tr></thead>
                <tbody>
                    {days.map((d) => (
                        <tr key={d.date}><td>{FULL.format(parse(d.date))}</td><td>{d.appointments}</td><td>{d.messages}</td></tr>
                    ))}
                </tbody>
            </table>
        </>
    );
}
