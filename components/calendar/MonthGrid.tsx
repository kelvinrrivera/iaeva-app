"use client";

import { eachDayOfInterval, format, isSameDay, isSameMonth } from "date-fns";
import { es } from "date-fns/locale";
import type { CalendarAppointment } from "./types";

interface Props {
    from: Date;
    to: Date;
    anchor: Date;
    appointments: CalendarAppointment[];
    onDayClick: (day: Date) => void;
    onAppointmentClick: (apt: CalendarAppointment) => void;
}

const MAX_CHIPS = 3;
const WEEKDAYS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];

export default function MonthGrid({ from, to, anchor, appointments, onDayClick, onAppointmentClick }: Props) {
    const days = eachDayOfInterval({ start: from, end: new Date(to.getTime() - 1) });
    const today = new Date();

    return (
        <div>
            <div className="grid grid-cols-7 border-b border-gray-200">
                {WEEKDAYS.map((d) => (
                    <div key={d} className="px-2 py-2 text-xs text-gray-500 capitalize">{d}</div>
                ))}
            </div>
            <div className="grid grid-cols-7 auto-rows-[minmax(7rem,1fr)]">
                {days.map((day) => {
                    const inMonth = isSameMonth(day, anchor);
                    const isToday = isSameDay(day, today);
                    const dayApts = appointments.filter((a) => isSameDay(a.start, day) && a.status !== "CANCELLED");
                    const extra = dayApts.length - MAX_CHIPS;
                    return (
                        <div
                            key={day.toISOString()}
                            className={`border-r border-b border-gray-100 p-1.5 min-w-0 cursor-pointer hover:bg-gray-50 transition-colors ${inMonth ? "bg-white" : "bg-gray-50/60"}`}
                            onClick={() => onDayClick(day)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onDayClick(day); } }}
                            aria-label={`${format(day, "EEEE d 'de' MMMM", { locale: es })}: ${dayApts.length} citas`}
                        >
                            <div className="flex items-center justify-between mb-1">
                                <span className={`text-xs font-semibold inline-flex items-center justify-center h-6 min-w-6 px-1 rounded-full ${isToday ? "bg-primary text-white" : inMonth ? "text-charcoal" : "text-gray-300"}`}>
                                    {format(day, "d")}
                                </span>
                                {dayApts.length > 0 && (
                                    <span className="text-[11px] text-gray-400 tabular-nums">{dayApts.length}</span>
                                )}
                            </div>
                            <div className="space-y-0.5">
                                {dayApts.slice(0, MAX_CHIPS).map((a) => (
                                    <button
                                        key={a.id}
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); onAppointmentClick(a); }}
                                        className="w-full flex items-center gap-1 rounded px-1 py-0.5 text-[11px] text-left hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                        style={{ background: a.color.bg, color: a.color.text }}
                                    >
                                        <span className="tabular-nums shrink-0 opacity-80">{format(a.start, "HH:mm")}</span>
                                        <span className="truncate font-medium">{a.clientName}</span>
                                    </button>
                                ))}
                                {extra > 0 && (
                                    <p className="text-[11px] text-gray-500 px-1">y {extra} más</p>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
