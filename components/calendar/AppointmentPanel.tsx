"use client";

import { useEffect, useState } from "react";
import { format, formatDistanceToNowStrict } from "date-fns";
import { es } from "date-fns/locale";
import {
    Ban,
    CalendarClock,
    CheckCircle2,
    Clock,
    DollarSign,
    Edit2,
    MessageCircle,
    Stethoscope,
    Trash2,
    UserRound,
    UserX,
    X,
} from "lucide-react";
import type { CalendarAppointment } from "./types";

interface Props {
    apt: CalendarAppointment;
    priceLabel: string;
    paidLabel?: string;
    busy: boolean;
    professionalWord: string;
    onClose: () => void;
    onEdit: () => void;
    onCharge: () => void;
    onStatus: (status: "CONFIRMED" | "COMPLETED" | "NO_SHOW" | "CANCELLED") => void;
    /** Sin ella no se ofrece borrar: solo lo hace quien gestiona la clínica. */
    onDelete?: () => void;
}

function waLink(phone: string) {
    return `https://wa.me/${phone.replace(/\D/g, "")}`;
}

function formatPhone(raw: string) {
    const d = raw.replace(/\D/g, "");
    if (d.length === 11 && d.startsWith("1")) return `+1 ${d.slice(1, 4)}-${d.slice(4, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
    return `+${d}`;
}

/** Panel lateral con todo lo que se puede hacer con una cita, a un clic. */
export default function AppointmentPanel({ apt, priceLabel, paidLabel, busy, professionalWord, onClose, onEdit, onCharge, onStatus, onDelete }: Props) {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);

    const closed = apt.status === "CANCELLED" || apt.status === "NO_SHOW";
    const [openedAt] = useState(() => Date.now());
    const started = apt.start.getTime() <= openedAt;
    const visits = apt.client?.visitCount ?? 0;

    return (
        <>
            <div className="fixed inset-0 z-[90] bg-charcoal/20" onClick={onClose} aria-hidden="true" />
            <aside
                role="dialog"
                aria-modal="true"
                aria-labelledby="apt-panel-title"
                className="fixed right-0 top-0 z-[95] h-full w-full sm:w-[24rem] bg-white shadow-2xl flex flex-col"
            >
                <div className="h-1.5 shrink-0" style={{ background: apt.color.bar }} />
                <header className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
                    <div className="min-w-0">
                        <p className="text-xs text-gray-500 first-letter:uppercase">
                            {format(apt.start, "EEEE d 'de' MMMM", { locale: es })}
                        </p>
                        <h2 id="apt-panel-title" className="text-xl font-bold text-charcoal mt-0.5 tabular-nums">
                            {format(apt.start, "HH:mm")} – {format(apt.end, "HH:mm")}
                        </h2>
                        <span className={`inline-flex mt-2 text-xs font-medium px-2 py-0.5 rounded-full ${
                            apt.status === "CONFIRMED" ? "bg-emerald-50 text-emerald-700" :
                            apt.status === "COMPLETED" ? "bg-sky-50 text-sky-700" :
                            apt.status === "NO_SHOW" ? "bg-red-50 text-red-700" :
                            apt.status === "CANCELLED" ? "bg-gray-100 text-gray-600" :
                            "bg-amber-50 text-amber-700"
                        }`}>
                            {apt.statusLabel}
                        </span>
                    </div>
                    <button onClick={onClose} aria-label="Cerrar" className="p-2 -mr-2 rounded-lg text-gray-400 hover:text-charcoal hover:bg-gray-100">
                        <X className="h-5 w-5" />
                    </button>
                </header>

                <div className="flex-1 overflow-y-auto px-5 pb-5 space-y-5">
                    {apt.risk && apt.risk.level !== "low" && (
                        <section
                            aria-label="Riesgo de ausencia"
                            className={`rounded-xl px-3.5 py-3 text-sm ${apt.risk.level === "high" ? "bg-red-50 text-red-900" : "bg-amber-50 text-amber-900"}`}
                        >
                            <p className="font-semibold">
                                {apt.risk.level === "high" ? "Riesgo alto de que no venga" : "Riesgo medio de que no venga"}
                            </p>
                            <ul className="mt-1 space-y-0.5 text-[13px] opacity-90">
                                {apt.risk.reasons.map((r) => <li key={r}>{r}</li>)}
                            </ul>
                            {!apt.patientConfirmedAt && (
                                <p className="mt-2 text-[13px] opacity-90">IAEVA le pedirá confirmación el día antes. Si no confirma, conviene llamarle.</p>
                            )}
                        </section>
                    )}
                    <section className="rounded-xl border border-gray-100 divide-y divide-gray-100">
                        <div className="flex items-center gap-3 p-3">
                            <UserRound className="h-4 w-4 text-gray-400 shrink-0" aria-hidden="true" />
                            <div className="min-w-0 flex-1">
                                <p className="font-semibold text-charcoal truncate">{apt.clientName}</p>
                                <p className="text-xs text-gray-500 tabular-nums">
                                    {formatPhone(apt.clientWhatsApp)}
                                    {visits > 0 && <> · {visits === 1 ? "1 visita" : `${visits} visitas`}</>}
                                </p>
                            </div>
                            <a
                                href={waLink(apt.clientWhatsApp)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1.5 rounded-lg"
                            >
                                <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" /> WhatsApp
                            </a>
                        </div>
                        <div className="flex items-center gap-3 p-3">
                            <Stethoscope className="h-4 w-4 text-gray-400 shrink-0" aria-hidden="true" />
                            <div className="min-w-0 flex-1">
                                <p className="text-sm text-charcoal truncate">{apt.service?.name ?? "Servicio"}</p>
                                <p className="text-xs text-gray-500">{apt.service?.duration ?? Math.round((apt.end.getTime() - apt.start.getTime()) / 60000)} min · {priceLabel}</p>
                            </div>
                        </div>
                        {apt.professionalName && (
                            <div className="flex items-center gap-3 p-3">
                                <span className="h-2.5 w-2.5 rounded-full shrink-0 ml-[3px] mr-[3px]" style={{ background: apt.color.bar }} aria-hidden="true" />
                                <p className="text-sm text-charcoal"><span className="text-gray-500 capitalize">{professionalWord}: </span>{apt.professionalName}</p>
                            </div>
                        )}
                        <div className="flex items-center gap-3 p-3">
                            <DollarSign className="h-4 w-4 text-gray-400 shrink-0" aria-hidden="true" />
                            {apt.paidAt ? (
                                <p className="text-sm text-emerald-700 font-medium">Cobrada · {paidLabel}</p>
                            ) : (
                                <p className="text-sm text-gray-600">Sin cobrar</p>
                            )}
                        </div>
                        {apt.reminder24hSentAt && (
                            <div className="flex items-center gap-3 p-3">
                                <Clock className="h-4 w-4 text-gray-400 shrink-0" aria-hidden="true" />
                                <p className="text-sm text-gray-600">
                                    Recordatorio enviado hace {formatDistanceToNowStrict(new Date(apt.reminder24hSentAt), { locale: es })}
                                </p>
                            </div>
                        )}
                        {apt.notes && (
                            <p className="p-3 text-sm text-gray-600 whitespace-pre-line">{apt.notes}</p>
                        )}
                    </section>

                    {!closed && (
                        <section className="grid grid-cols-2 gap-2">
                            {!apt.paidAt && (
                                <button disabled={busy} onClick={onCharge} className="col-span-2 inline-flex items-center justify-center gap-2 rounded-xl bg-primary text-white font-semibold py-2.5 hover:bg-primary-dark disabled:opacity-50">
                                    <DollarSign className="h-4 w-4" aria-hidden="true" /> Cobrar
                                </button>
                            )}
                            {apt.status === "SCHEDULED" && (
                                <button disabled={busy} onClick={() => onStatus("CONFIRMED")} className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 py-2 text-sm font-medium text-charcoal hover:bg-gray-50 disabled:opacity-50">
                                    <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" /> Confirmar
                                </button>
                            )}
                            {apt.status !== "COMPLETED" && (
                                <button disabled={busy} onClick={() => onStatus("COMPLETED")} className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 py-2 text-sm font-medium text-charcoal hover:bg-gray-50 disabled:opacity-50">
                                    <CheckCircle2 className="h-4 w-4 text-sky-600" aria-hidden="true" /> Atendida
                                </button>
                            )}
                            {started && apt.status !== "COMPLETED" && (
                                <button disabled={busy} onClick={() => onStatus("NO_SHOW")} className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 py-2 text-sm font-medium text-charcoal hover:bg-gray-50 disabled:opacity-50">
                                    <UserX className="h-4 w-4 text-red-600" aria-hidden="true" /> No asistió
                                </button>
                            )}
                            <button disabled={busy} onClick={onEdit} className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 py-2 text-sm font-medium text-charcoal hover:bg-gray-50 disabled:opacity-50">
                                <CalendarClock className="h-4 w-4 text-gray-500" aria-hidden="true" /> Cambiar
                            </button>
                        </section>
                    )}
                </div>

                <footer className="border-t border-gray-100 px-5 py-3 flex items-center justify-between gap-2">
                    {!closed ? (
                        <button disabled={busy} onClick={() => onStatus("CANCELLED")} className="inline-flex items-center gap-1.5 text-sm font-medium text-red-600 hover:text-red-700 disabled:opacity-50">
                            <Ban className="h-4 w-4" aria-hidden="true" /> Cancelar cita
                        </button>
                    ) : (
                        <button disabled={busy} onClick={onEdit} className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-charcoal disabled:opacity-50">
                            <Edit2 className="h-4 w-4" aria-hidden="true" /> Editar
                        </button>
                    )}
                    {onDelete && <button disabled={busy} onClick={onDelete} className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-red-600 disabled:opacity-50">
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Eliminar
                    </button>}
                </footer>
            </aside>
        </>
    );
}
