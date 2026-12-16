"use client";

import { useEffect, useRef, useState } from "react";
import { format, isSameDay } from "date-fns";
import { Check, Repeat } from "lucide-react";
import { layoutOverlaps } from "@/lib/calendar/layout";
import type { CalendarAppointment } from "./types";

const HOUR_PX = 88; // 22 px por cuarto de hora: una cita de 30 min muestra nombre y servicio.

export interface GridColumn {
    key: string;
    date: Date;
    title: string;
    subtitle?: string;
    /** Columna de un profesional concreto (vista día). */
    professionalId?: string | null;
    accent?: string;
}

interface Props {
    columns: GridColumn[];
    appointments: CalendarAppointment[];
    hours: [number, number];
    /** Columnas que son de un profesional: filtra por profesional además de por fecha. */
    byProfessional: boolean;
    onSlotClick: (start: Date, professionalId?: string | null) => void;
    onAppointmentClick: (apt: CalendarAppointment) => void;
}

/** «9 a. m.», «3 p. m.»: formato de 12 horas habitual en República Dominicana. */
function hourLabel(h: number) {
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}\u00a0${h < 12 || h === 24 ? "a.\u00a0m." : "p.\u00a0m."}`;
}

function minutesSince(hourStart: number, d: Date) {
    return (d.getHours() - hourStart) * 60 + d.getMinutes();
}

export default function TimeGrid({ columns, appointments, hours, byProfessional, onSlotClick, onAppointmentClick }: Props) {
    const [startH, endH] = hours;
    const totalH = endH - startH;
    const scroller = useRef<HTMLDivElement>(null);
    const [now, setNow] = useState(() => new Date());

    // La línea de «ahora» avanza sola.
    useEffect(() => {
        const t = setInterval(() => setNow(new Date()), 60_000);
        return () => clearInterval(t);
    }, []);

    // Al abrir, se ve la hora actual (o las 8:00), no la madrugada.
    const firstKey = columns[0]?.key;
    useEffect(() => {
        const el = scroller.current;
        if (!el) return;
        const showsToday = columns.some((c) => isSameDay(c.date, new Date()));
        const target = showsToday ? Math.max(startH, new Date().getHours() - 1) : Math.max(startH, 8);
        el.scrollTop = Math.max(0, (target - startH) * HOUR_PX - 12);
        // Solo al cambiar de periodo, no en cada recarga de datos.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [firstKey, startH]);

    const handleColumnClick = (e: React.MouseEvent<HTMLDivElement>, col: GridColumn) => {
        if ((e.target as HTMLElement).closest("[data-apt]")) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const y = e.clientY - rect.top;
        const quarter = Math.floor(y / (HOUR_PX / 4));
        const start = new Date(col.date);
        start.setHours(startH, 0, 0, 0);
        start.setMinutes(quarter * 15);
        onSlotClick(start, col.professionalId);
    };

    return (
        <div ref={scroller} className="relative overflow-auto max-h-[calc(100vh-15rem)] min-h-[28rem]">
            <div className="min-w-fit" style={{ ["--cols" as string]: columns.length }}>
                {/* Cabecera de columnas */}
                <div className="sticky top-0 z-20 grid bg-white border-b border-gray-200" style={{ gridTemplateColumns: `3.5rem repeat(${columns.length}, minmax(8.5rem, 1fr))` }}>
                    <div className="border-r border-gray-100" />
                    {columns.map((c) => {
                        const today = isSameDay(c.date, now);
                        return (
                            <div key={c.key} className="px-2 py-2.5 border-r border-gray-100 last:border-r-0 min-w-0">
                                {byProfessional ? (
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: c.accent }} aria-hidden="true" />
                                        <span className="text-sm font-semibold text-charcoal truncate">{c.title}</span>
                                        {c.subtitle && <span className="text-xs text-gray-400 shrink-0">{c.subtitle}</span>}
                                    </div>
                                ) : (
                                    <div className="flex items-baseline gap-1.5">
                                        <span className="text-xs text-gray-500 capitalize">{c.title}</span>
                                        <span className={`text-lg font-bold leading-none ${today ? "text-white bg-primary rounded-full w-8 h-8 inline-flex items-center justify-center text-base" : "text-charcoal"}`}>
                                            {c.subtitle}
                                        </span>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>

                {/* Cuerpo */}
                <div className="grid relative" style={{ gridTemplateColumns: `3.5rem repeat(${columns.length}, minmax(8.5rem, 1fr))`, height: totalH * HOUR_PX }}>
                    {/* Columna de horas */}
                    <div className="relative border-r border-gray-100">
                        {Array.from({ length: totalH }).map((_, i) => (
                            <div key={i} className="absolute right-2 -translate-y-1/2 text-[11px] text-gray-400 tabular-nums" style={{ top: i * HOUR_PX }}>
                                {i === 0 ? "" : hourLabel(startH + i)}
                            </div>
                        ))}
                    </div>

                    {columns.map((col) => {
                        const colApts = appointments.filter((a) =>
                            isSameDay(a.start, col.date) && (!byProfessional || a.professionalId === col.professionalId),
                        );
                        const placed = layoutOverlaps(colApts);
                        const today = isSameDay(col.date, now);
                        const nowTop = (minutesSince(startH, now) / 60) * HOUR_PX;
                        return (
                            <div
                                key={col.key}
                                className={`relative border-r border-gray-100 last:border-r-0 cursor-pointer ${today && !byProfessional ? "bg-primary/[0.03]" : ""}`}
                                onClick={(e) => handleColumnClick(e, col)}
                                role="presentation"
                            >
                                {/* Líneas de hora y media hora */}
                                {Array.from({ length: totalH }).map((_, i) => (
                                    <div key={i} className="absolute inset-x-0 border-t border-gray-100" style={{ top: i * HOUR_PX }}>
                                        <div className="absolute inset-x-0 border-t border-dashed border-gray-50" style={{ top: HOUR_PX / 2 }} />
                                    </div>
                                ))}

                                {placed.map(({ item: a, lane, lanes }) => {
                                    const top = (minutesSince(startH, a.start) / 60) * HOUR_PX;
                                    const mins = Math.max(15, (a.end.getTime() - a.start.getTime()) / 60000);
                                    const height = Math.max(20, (mins / 60) * HOUR_PX - 2);
                                    const cancelled = a.status === "CANCELLED";
                                    const noShow = a.status === "NO_SHOW";
                                    const done = a.status === "COMPLETED";
                                    const unconfirmed = a.status === "SCHEDULED";
                                    const compact = height < 36;
                                    return (
                                        <button
                                            key={a.id}
                                            data-apt
                                            type="button"
                                            onClick={() => onAppointmentClick(a)}
                                            className={`absolute rounded-md text-left overflow-hidden px-2 py-1 text-xs transition-shadow hover:shadow-md hover:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:z-10 ${cancelled || noShow ? "opacity-60" : ""}`}
                                            style={{
                                                top: top + 1,
                                                height,
                                                left: `calc(${(lane / lanes) * 100}% + 2px)`,
                                                width: `calc(${100 / lanes}% - 4px)`,
                                                background: cancelled ? "#f3f4f6" : a.color.bg,
                                                color: cancelled ? "#6b7280" : a.color.text,
                                                borderLeft: `3px ${unconfirmed ? "dashed" : "solid"} ${noShow ? "#dc2626" : cancelled ? "#9ca3af" : a.color.bar}`,
                                            }}
                                            aria-label={`${format(a.start, "HH:mm")} ${a.clientName}, ${a.service?.name ?? ""}, ${a.statusLabel}${a.risk?.level === "high" ? ", riesgo alto de ausencia" : ""}`}
                                        >
                                            <div className={`flex items-center gap-1 font-semibold ${cancelled ? "line-through" : ""} ${compact ? "truncate" : ""}`}>
                                                {done && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                                                {a.isRecurringClient && <Repeat className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />}
                                                <span className="truncate">{compact ? `${format(a.start, "HH:mm")} ${a.clientName}` : a.clientName}</span>
                                                {a.risk?.level === "high" && (
                                                    <span className="ml-auto shrink-0 h-2 w-2 rounded-full bg-red-600 ring-2 ring-white/70" title="Riesgo alto de ausencia" aria-hidden="true" />
                                                )}
                                            </div>
                                            {!compact && (
                                                <div className="truncate opacity-80">
                                                    {format(a.start, "HH:mm")}–{format(a.end, "HH:mm")} · {a.service?.name}
                                                </div>
                                            )}
                                            {height > 64 && a.professionalName && !byProfessional && (
                                                <div className="truncate opacity-70">{a.professionalName}</div>
                                            )}
                                        </button>
                                    );
                                })}

                                {today && nowTop >= 0 && nowTop <= totalH * HOUR_PX && (
                                    <div className="absolute inset-x-0 z-10 pointer-events-none" style={{ top: nowTop }} aria-hidden="true">
                                        <div className="h-px bg-red-500" />
                                        <div className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-red-500" />
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
