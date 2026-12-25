"use client";

/** «Ver como»: el administrador ve el panel como lo ve cada rol, o la clínica como un paciente. */

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Check, ConciergeBell, Eye, Loader2, ShieldCheck, Smartphone, Stethoscope, UsersRound } from "lucide-react";
import type { ViewableRole } from "@/lib/auth/view-as";

const PATIENT_PATH = "/dashboard/vista-paciente";

const VIEWS = [
    { key: "admin", role: null, href: "/dashboard", icon: ShieldCheck, label: "Administrador", hint: "Tu vista, con todo." },
    { key: "TEAM_LEADER", role: "TEAM_LEADER", href: "/dashboard", icon: UsersRound, label: "Líder de equipo", hint: "Gestiona la clínica, sin finanzas ni ajustes." },
    { key: "RECEPTIONIST", role: "RECEPTIONIST", href: "/dashboard/calendar", icon: ConciergeBell, label: "Recepción", hint: "Agenda de todos, sala de espera, conversaciones y contacto." },
    { key: "PROFESSIONAL", role: "PROFESSIONAL", href: "/dashboard/calendar", icon: Stethoscope, label: "Médico o profesional", hint: "Solo sus citas, sus pacientes y sus conversaciones." },
    { key: "patient", role: null, href: PATIENT_PATH, icon: Smartphone, label: "Paciente", hint: "El chat del asistente y la página de reservas." },
] as const;

/** Cambia la vista y recarga entera la página: las pantallas ya visitadas eran de otro rol. */
function useSwitchView() {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    const go = async (role: ViewableRole | null, href: string, professionalId?: string) => {
        setBusy(true);
        setError(false);
        const res = await fetch("/api/auth/view-as", {
            method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, professionalId }),
        }).catch(() => null);
        if (res?.ok) { window.location.assign(href); return; }
        setBusy(false);
        setError(true);
    };
    return { busy, error, go };
}

export function ViewAsButton({ viewing }: { viewing: ViewableRole | null }) {
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    const { busy, error, go } = useSwitchView();
    const pathname = usePathname();
    const current = viewing ?? (pathname === PATIENT_PATH ? "patient" : "admin");

    useEffect(() => {
        if (!open) return;
        const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
        const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
        document.addEventListener("mousedown", outside);
        document.addEventListener("keydown", escape);
        return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", escape); };
    }, [open]);

    return (
        <div className="relative shrink-0" ref={box}>
            <button
                type="button"
                onClick={() => setOpen(!open)}
                aria-expanded={open}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-bold text-charcoal hover:bg-gray-50"
            >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Eye className="h-4 w-4 text-primary" aria-hidden />}
                Ver como
            </button>
            {open && (
                <div className="absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-gray-100 bg-white p-1.5 shadow-lg">
                    {VIEWS.map(({ key, role, href, icon: Icon, label, hint }) => (
                        <button
                            key={key}
                            type="button"
                            disabled={busy}
                            aria-current={current === key ? "true" : undefined}
                            onClick={() => void go(role, href)}
                            className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-gray-50 disabled:opacity-50"
                        >
                            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                            <span className="min-w-0 flex-1">
                                <span className="block text-sm font-bold text-charcoal">{label}</span>
                                <span className="block text-xs text-gray-500">{hint}</span>
                            </span>
                            {current === key && <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />}
                        </button>
                    ))}
                    {error && <p role="alert" className="px-3 py-2 text-xs font-medium text-red-700">No se pudo cambiar la vista. Inténtalo otra vez.</p>}
                </div>
            )}
        </div>
    );
}

export function ViewAsBanner({ viewing, professionals, professionalId }: {
    viewing: ViewableRole;
    professionals: { id: string; name: string }[];
    professionalId: string | null;
}) {
    const { busy, error, go } = useSwitchView();
    const label = VIEWS.find((v) => v.key === viewing)!.label.toLowerCase();
    return (
        <div role="status" className="shrink-0 bg-charcoal px-4 py-2.5 text-white md:px-6">
            <div className="flex flex-col items-start justify-between gap-2 sm:flex-row sm:items-center sm:gap-4">
                <p className="text-sm">
                    <strong>Ves el panel como {label}.</strong> Los cambios que hagas se guardan de verdad.
                    {error && <span className="ml-1 font-bold">No se pudo salir de la vista. Inténtalo otra vez.</span>}
                </p>
                {professionals.length > 0 && (
                    <label className="flex items-center gap-2 text-sm sm:ml-auto">
                        Agenda de
                        <select
                            value={professionalId ?? ""}
                            disabled={busy}
                            onChange={(e) => void go("PROFESSIONAL", window.location.pathname, e.target.value)}
                            className="max-w-[12rem] rounded-lg border-0 bg-white/15 py-1 pl-2 pr-7 text-sm font-semibold text-white [&>option]:text-charcoal"
                        >
                            {!professionalId && <option value="">Elige</option>}
                            {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                    </label>
                )}
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => void go(null, "/dashboard")}
                    className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-charcoal hover:bg-gray-100 disabled:opacity-60"
                >
                    Volver a administrador
                </button>
            </div>
        </div>
    );
}
