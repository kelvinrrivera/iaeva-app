"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import {
    Monitor, Loader2, Check, DoorOpen, Undo2, BellRing, UserX, MessageCircle, ChevronDown,
} from "lucide-react";
import { useToast } from "@/contexts/ToastContext";
import { useTerminology } from "@/contexts/TerminologyContext";
import { colorForIndex } from "@/lib/calendar/layout";
import { stageOf, minutesBetween, type WaitingRoomAction } from "@/lib/waiting-room";
import { useWaitingRoom, type WaitingRoomAppointment } from "@/components/waiting-room/useWaitingRoom";

type Color = ReturnType<typeof colorForIndex>;

function hm(d: string) {
    return format(new Date(d), "h:mm a", { locale: es });
}

function duration(min: number) {
    if (min < 60) return `${min} min`;
    return `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** Espera a partir de la cual se avisa en ámbar y en rojo. */
const WAIT_WARN = 15;
const WAIT_ALERT = 30;
/** Margen antes de marcar a alguien como «llega tarde». */
const LATE_AFTER = 5;

export default function WaitingRoomPage() {
    const toast = useToast();
    const { terminology } = useTerminology();
    const { data, error, now, refresh, setData } = useWaitingRoom(15_000);
    const [proFilter, setProFilter] = useState<string>("all");
    const [busy, setBusy] = useState<string | null>(null);
    const [showFinished, setShowFinished] = useState(false);

    const colorByPro = useMemo(() => {
        const m = new Map<string, Color>();
        data?.professionals.forEach((p, i) => m.set(p.id, colorForIndex(i)));
        return m;
    }, [data?.professionals]);

    const groups = useMemo(() => {
        const g = {
            expected: [] as WaitingRoomAppointment[],
            waiting: [] as WaitingRoomAppointment[],
            in_consult: [] as WaitingRoomAppointment[],
            finished: [] as WaitingRoomAppointment[],
        };
        for (const a of data?.appointments ?? []) {
            if (proFilter !== "all" && a.professionalId !== proFilter) continue;
            const s = stageOf(a);
            if (s === "expected") g.expected.push(a);
            else if (s === "waiting") g.waiting.push(a);
            else if (s === "in_consult") g.in_consult.push(a);
            else if (s === "done" || s === "no_show") g.finished.push(a);
        }
        g.waiting.sort((a, b) => +new Date(a.arrivedAt!) - +new Date(b.arrivedAt!));
        g.in_consult.sort((a, b) => +new Date(a.calledAt ?? a.startTime) - +new Date(b.calledAt ?? b.startTime));
        return g;
    }, [data, proFilter]);

    async function act(a: WaitingRoomAppointment, action: WaitingRoomAction, okMessage: string) {
        setBusy(a.id);
        try {
            const res = await fetch(`/api/appointments/${a.id}`, {
                method: "PATCH",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ waitingRoom: action }),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) {
                toast.error(body.error || "No se pudo actualizar el turno");
            } else {
                // Se aplica ya lo devuelto para que la tarjeta cambie de columna sin esperar.
                setData((d) => d && {
                    ...d,
                    appointments: d.appointments.map((x) => x.id === a.id ? {
                        ...x,
                        status: body.status ?? x.status,
                        arrivedAt: body.arrivedAt !== undefined ? body.arrivedAt : x.arrivedAt,
                        calledAt: body.calledAt !== undefined ? body.calledAt : x.calledAt,
                    } : x),
                });
                toast.success(okMessage);
            }
        } catch {
            toast.error("Sin conexión. Inténtalo de nuevo.");
        } finally {
            setBusy(null);
            refresh();
        }
    }

    const today = upperFirst(format(new Date(now), "EEEE d 'de' MMMM", { locale: es }));
    const multiPro = (data?.professionals.length ?? 0) > 1;
    const client = terminology.client.client.toLowerCase();

    const cardProps = { now, busy, act, colorByPro, multiPro };

    return (
        <div className="space-y-5 pb-16">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-black text-charcoal">Sala de espera</h1>
                    <p className="text-sm text-gray-500" suppressHydrationWarning>
                        {today}
                        {data && (
                            <>
                                {" · "}{groups.waiting.length} en sala · {groups.in_consult.length} en consulta · {groups.expected.length} por llegar
                            </>
                        )}
                    </p>
                </div>
                <Link
                    href="/dashboard/sala-de-espera/pantalla"
                    target="_blank"
                    className="inline-flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-bold text-charcoal hover:border-primary/40 hover:text-primary"
                >
                    <Monitor className="h-4 w-4" />
                    Abrir pantalla de la sala
                </Link>
            </div>

            {multiPro && data && (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por profesional">
                    <FilterChip active={proFilter === "all"} onClick={() => setProFilter("all")}>Todos</FilterChip>
                    {data.professionals.map((p) => (
                        <FilterChip key={p.id} active={proFilter === p.id} onClick={() => setProFilter(p.id)} color={colorByPro.get(p.id)}>
                            {p.name}
                        </FilterChip>
                    ))}
                </div>
            )}

            {error && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">{error}</p>
            )}

            {!data ? (
                <div className="flex justify-center py-24"><Loader2 className="h-6 w-6 animate-spin text-gray-300" /></div>
            ) : data.appointments.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-gray-200 bg-white px-6 py-16 text-center">
                    <p className="font-bold text-charcoal">Hoy no hay citas</p>
                    <p className="mt-1 text-sm text-gray-500">Cuando haya citas para hoy aparecerán aquí para marcar quién llega y quién pasa a consulta.</p>
                </div>
            ) : (
                <div className="grid gap-4 lg:grid-cols-3">
                    <Column
                        title="Por llegar"
                        count={groups.expected.length}
                        empty={`No queda ningún ${client} por llegar.`}
                        className="order-3 lg:order-1"
                    >
                        {groups.expected.map((a) => <ExpectedCard key={a.id} a={a} {...cardProps} />)}
                    </Column>
                    <Column
                        title="En sala"
                        count={groups.waiting.length}
                        empty="La sala está vacía."
                        className="order-1 lg:order-2"
                        highlight
                    >
                        {groups.waiting.map((a, i) => <WaitingCard key={a.id} a={a} position={i + 1} {...cardProps} />)}
                    </Column>
                    <Column
                        title="En consulta"
                        count={groups.in_consult.length}
                        empty="Nadie en consulta ahora."
                        className="order-2 lg:order-3"
                    >
                        {groups.in_consult.map((a) => <ConsultCard key={a.id} a={a} {...cardProps} />)}
                    </Column>
                </div>
            )}

            {groups.finished.length > 0 && (
                <section className="rounded-2xl border border-gray-100 bg-white">
                    <button
                        onClick={() => setShowFinished((v) => !v)}
                        aria-expanded={showFinished}
                        className="flex w-full items-center justify-between px-4 py-3 text-sm font-bold text-gray-600"
                    >
                        Finalizadas hoy ({groups.finished.length})
                        <ChevronDown className={`h-4 w-4 transition-transform ${showFinished ? "rotate-180" : ""}`} />
                    </button>
                    {showFinished && (
                        <ul className="divide-y divide-gray-100 border-t border-gray-100">
                            {groups.finished.map((a) => {
                                const noShow = a.status === "NO_SHOW";
                                return (
                                    <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                                        <span className="w-16 tabular-nums text-gray-400">{hm(a.startTime)}</span>
                                        <span className="flex-1 font-semibold text-charcoal">{a.clientName}</span>
                                        <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${noShow ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>
                                            {noShow ? "No vino" : "Atendida"}
                                        </span>
                                        {noShow && (
                                            <button
                                                onClick={() => act(a, "arrive", `${a.clientName} está en sala`)}
                                                disabled={busy === a.id}
                                                className="text-xs font-bold text-primary hover:underline disabled:opacity-50"
                                            >
                                                Sí llegó
                                            </button>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>
            )}
        </div>
    );
}

function upperFirst(s: string) {
    return s.charAt(0).toUpperCase() + s.slice(1);
}

function FilterChip({ active, onClick, color, children }: { active: boolean; onClick: () => void; color?: Color; children: React.ReactNode }) {
    return (
        <button
            onClick={onClick}
            aria-pressed={active}
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${
                active ? "border-charcoal bg-charcoal text-white" : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
            }`}
        >
            {color && <span className="h-2 w-2 rounded-full" style={{ background: color.bar }} />}
            {children}
        </button>
    );
}

function Column({ title, count, empty, className, highlight, children }: {
    title: string; count: number; empty: string; className?: string; highlight?: boolean; children: React.ReactNode;
}) {
    return (
        <section className={`rounded-2xl p-3 ${highlight ? "bg-primary/5 ring-1 ring-primary/15" : "bg-gray-50"} ${className ?? ""}`}>
            <h2 className="mb-3 flex items-center justify-between px-1 text-sm font-black text-charcoal">
                {title}
                <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold tabular-nums text-gray-500">{count}</span>
            </h2>
            <div className="space-y-2">
                {count === 0 ? <p className="px-1 py-6 text-center text-sm text-gray-400">{empty}</p> : children}
            </div>
        </section>
    );
}

interface CardProps {
    a: WaitingRoomAppointment;
    now: number;
    busy: string | null;
    act: (a: WaitingRoomAppointment, action: WaitingRoomAction, ok: string) => void;
    colorByPro: Map<string, Color>;
    multiPro: boolean;
}

function CardShell({ a, colorByPro, multiPro, children, top }: CardProps & { children: React.ReactNode; top: React.ReactNode }) {
    const color = colorByPro.get(a.professionalId);
    return (
        <article className="rounded-xl border border-gray-100 bg-white p-3 shadow-sm" style={{ borderLeft: `4px solid ${color?.bar ?? "#d1d5db"}` }}>
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                    <p className="truncate font-bold text-charcoal">{a.clientName}</p>
                    <p className="truncate text-xs text-gray-500">
                        {a.service?.name ?? "Cita"}
                        {multiPro && a.professional?.name && <> · {a.professional.name}</>}
                    </p>
                </div>
                {top}
            </div>
            {a.notes && <p className="mt-1.5 line-clamp-2 text-xs italic text-gray-500">{a.notes}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">{children}</div>
        </article>
    );
}

function PrimaryButton({ onClick, disabled, icon, children }: { onClick: () => void; disabled: boolean; icon: React.ReactNode; children: React.ReactNode }) {
    return (
        <button
            onClick={onClick}
            disabled={disabled}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white hover:bg-primary/90 disabled:opacity-50"
        >
            {disabled ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon}
            {children}
        </button>
    );
}

function GhostButton({ onClick, disabled, icon, children, danger }: { onClick: () => void; disabled: boolean; icon: React.ReactNode; children: React.ReactNode; danger?: boolean }) {
    return (
        <button
            onClick={onClick}
            disabled={disabled}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                danger ? "text-gray-500 hover:bg-red-50 hover:text-red-700" : "text-gray-500 hover:bg-gray-100 hover:text-charcoal"
            }`}
        >
            {icon}
            {children}
        </button>
    );
}

function ExpectedCard(props: CardProps) {
    const { a, now, busy, act } = props;
    const late = minutesBetween(a.startTime, new Date(now));
    const isLate = now > +new Date(a.startTime) + LATE_AFTER * 60_000;
    const started = now >= +new Date(a.startTime);
    const phone = a.clientWhatsApp?.replace(/\D/g, "");
    return (
        <CardShell
            {...props}
            top={
                <div className="shrink-0 text-right">
                    <p className="text-sm font-black tabular-nums text-charcoal">{hm(a.startTime)}</p>
                    {isLate && <p className="text-[11px] font-bold text-red-600">Tarde · {duration(late)}</p>}
                    {!isLate && a.status === "SCHEDULED" && <p className="text-[11px] font-semibold text-amber-700">Sin confirmar</p>}
                </div>
            }
        >
            <PrimaryButton onClick={() => act(a, "arrive", `${a.clientName} está en sala`)} disabled={busy === a.id} icon={<Check className="h-3.5 w-3.5" />}>
                Llegó
            </PrimaryButton>
            {phone && (
                <a
                    href={`https://wa.me/${phone}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-gray-500 hover:bg-gray-100 hover:text-charcoal"
                >
                    <MessageCircle className="h-3.5 w-3.5" />
                    WhatsApp
                </a>
            )}
            {started && (
                <GhostButton onClick={() => act(a, "no_show", `${a.clientName}: no vino`)} disabled={busy === a.id} icon={<UserX className="h-3.5 w-3.5" />} danger>
                    No vino
                </GhostButton>
            )}
        </CardShell>
    );
}

function WaitingCard(props: CardProps & { position: number }) {
    const { a, now, busy, act, position } = props;
    const waited = minutesBetween(a.arrivedAt!, new Date(now));
    const tone = waited >= WAIT_ALERT ? "bg-red-50 text-red-700" : waited >= WAIT_WARN ? "bg-amber-50 text-amber-800" : "bg-gray-100 text-gray-600";
    return (
        <CardShell
            {...props}
            top={
                <div className="shrink-0 text-right">
                    <p className={`rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${tone}`}>{waited < 1 ? "Recién llegado" : `Espera ${duration(waited)}`}</p>
                    <p className="mt-1 text-[11px] text-gray-400">Turno {position} · cita {hm(a.startTime)}</p>
                </div>
            }
        >
            <PrimaryButton onClick={() => act(a, "call", `${a.clientName} pasa a consulta`)} disabled={busy === a.id} icon={<DoorOpen className="h-3.5 w-3.5" />}>
                Pasar a consulta
            </PrimaryButton>
            <GhostButton onClick={() => act(a, "unarrive", "Llegada deshecha")} disabled={busy === a.id} icon={<Undo2 className="h-3.5 w-3.5" />}>
                Deshacer llegada
            </GhostButton>
        </CardShell>
    );
}

function ConsultCard(props: CardProps) {
    const { a, now, busy, act } = props;
    const since = a.calledAt ?? a.startTime;
    const mins = minutesBetween(since, new Date(now));
    const planned = a.service?.duration ?? 30;
    const over = mins > planned;
    return (
        <CardShell
            {...props}
            top={
                <div className="shrink-0 text-right">
                    <p className={`text-xs font-bold tabular-nums ${over ? "text-amber-700" : "text-emerald-700"}`}>{duration(mins)} de {duration(planned)}</p>
                    <p className="mt-1 text-[11px] text-gray-400">desde {hm(since)}</p>
                </div>
            }
        >
            <PrimaryButton onClick={() => act(a, "complete", `${a.clientName}: atendida`)} disabled={busy === a.id} icon={<Check className="h-3.5 w-3.5" />}>
                Atendida
            </PrimaryButton>
            <GhostButton onClick={() => act(a, "recall", "Llamada repetida en la pantalla")} disabled={busy === a.id} icon={<BellRing className="h-3.5 w-3.5" />}>
                Volver a llamar
            </GhostButton>
        </CardShell>
    );
}
