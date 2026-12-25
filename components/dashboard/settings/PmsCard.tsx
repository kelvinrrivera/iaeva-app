"use client";

/** Ajustes → Integraciones: conexión directa con Dentalink o Medilink. */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CalendarSync, Loader2, RefreshCw } from "lucide-react";
import { useToast } from "@/contexts/ToastContext";

type Provider = "dentalink" | "medilink";
interface Branch { id: number; name: string }
interface ExternalPro { id: number; name: string; branchIds: number[] }
interface Options { branches: Branch[]; professionals: ExternalPro[] }
interface Link { professionalId: string; externalId: number; branchId: number }
interface Conflict { id: string; reason: string | null; clientName: string | null; startTime: string | null; status: string | null }
interface Overview {
    connection: { provider: Provider; status: "draft" | "active"; lastSyncAt: string | null; lastError: string | null; canConfirm: boolean; links: Link[] } | null;
    team: { id: string; name: string }[];
    conflicts: Conflict[];
    pending: number;
    timezone: string | null;
}

const LABEL: Record<Provider, string> = { dentalink: "Dentalink", medilink: "Medilink" };

const SYNC_ERROR: Record<string, string> = {
    auth: "ya no acepta el token. Crea uno nuevo y pégalo aquí.",
    rate: "está recibiendo demasiadas peticiones. Lo volvemos a intentar solos.",
    rejected: "rechazó la consulta. Revisa los permisos del token.",
    unavailable: "no responde. Lo volvemos a intentar solos cada 5 minutos.",
    internal: "no se pudo leer. Lo volvemos a intentar solos cada 5 minutos.",
};

const conflictText = (reason: string | null, label: string) => ({
    taken: `Esa hora ya está ocupada en ${label}.`,
    refused: `${label} no dejó guardar la cita aunque la hora está libre.`,
    missing: `La cita ya no existe en ${label}.`,
    overlap: `En ${label} la movieron a una hora que aquí está ocupada.`,
    professional_not_linked: `En ${label} está con un profesional sin emparejar.`,
    no_cancel_state: `${label} no tiene un estado para anular citas.`,
}[reason ?? ""] ?? `No se pudo enviar a ${label}.`);

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
    const res = await fetch(url, {
        method, credentials: "include", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message ?? "No se pudo completar la acción.");
    return data as T;
}

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Empareja por nombre lo que sea evidente; el resto lo elige la clínica. */
function suggest(team: Overview["team"], options: Options, saved: Link[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const p of team) {
        const link = saved.find((l) => l.professionalId === p.id);
        if (link) { out[p.id] = `${link.externalId}:${link.branchId}`; continue; }
        const words = plain(p.name).replace(/\bdra?\b\.?/g, "").split(/[^a-z]+/).filter(Boolean);
        const hits = options.professionals.filter((e) => words.length > 1 && words.every((w) => plain(e.name).includes(w)));
        const branches = hits.length === 1 ? choicesFor(hits[0], options.branches) : [];
        out[p.id] = branches.length === 1 ? `${hits[0].id}:${branches[0].id}` : "";
    }
    return out;
}

const choicesFor = (p: ExternalPro, branches: Branch[]) =>
    p.branchIds.length ? branches.filter((b) => p.branchIds.includes(b.id)) : branches;

const field = "mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm";
const primary = "inline-flex items-center gap-1.5 rounded-xl bg-primary text-white px-4 py-2 text-sm font-bold disabled:opacity-50";
const secondary = "inline-flex items-center gap-1.5 rounded-xl border border-gray-200 px-3 py-2 text-sm font-bold text-charcoal hover:bg-gray-50 disabled:opacity-50";

export default function PmsCard() {
    const toast = useToast();
    const [data, setData] = useState<Overview | null>(null);
    const [options, setOptions] = useState<Options | null>(null);
    const [map, setMap] = useState<Record<string, string>>({});
    const [provider, setProvider] = useState<Provider>("dentalink");
    const [token, setToken] = useState("");
    const [changingToken, setChangingToken] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    const [pilot] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("piloto") === "1");

    const load = useCallback(async () => {
        const d = await call<Overview>("/api/integrations/pms").catch(() => null);
        setData(d);
        return d;
    }, []);
    useEffect(() => { void load(); }, [load]);

    const run = async (key: string, fn: () => Promise<void>) => {
        setBusy(key);
        try { await fn(); } catch (e) { toast.error(e instanceof Error ? e.message : "No se pudo completar la acción."); } finally { setBusy(null); }
    };

    // Sin anunciar todavía: solo la ve quien ya está conectado o entra con el enlace de piloto (&piloto=1).
    if (!data || (!data.connection && !pilot)) return null;
    const conn = data.connection;
    const current = conn?.provider ?? provider;
    const label = LABEL[current];
    const when = (iso: string) => new Date(iso).toLocaleString("es", { dateStyle: "medium", timeStyle: "short", timeZone: data.timezone ?? undefined });

    const showOptions = (o: Options, d: Overview) => { setOptions(o); setMap(suggest(d.team, o, d.connection?.links ?? [])); };

    const connect = () => run("connect", async () => {
        const o = await call<Options>("/api/integrations/pms", "POST", { provider: current, token });
        setToken("");
        setChangingToken(false);
        const d = await load();
        if (d?.connection?.status === "active") toast.success("Token actualizado");
        else if (d) showOptions(o, d);
    });
    const openMapping = () => run("map", async () => showOptions(await call<Options>("/api/integrations/pms/options"), data));
    const activate = () => run("activate", async () => {
        const links = Object.entries(map).filter(([, v]) => v).map(([professionalId, v]) => {
            const [externalId, branchId] = v.split(":").map(Number);
            return { professionalId, externalId, branchId };
        });
        const r = await call<{ ok: boolean }>("/api/integrations/pms", "PUT", { links });
        setOptions(null);
        await load();
        if (r.ok) toast.success("Agendas igualadas");
        else toast.error(`Se guardó, pero ${label} no terminó de responder. Lo volvemos a intentar solos.`);
    });
    const syncNow = () => run("sync", async () => {
        const r = await call<{ ok: boolean }>("/api/integrations/pms/sync", "POST");
        await load();
        if (r.ok) toast.success("Agendas igualadas");
    });
    const disconnect = () => {
        if (!confirm(`¿Desconectar ${label}? Las citas se quedan en los dos sitios, pero IAEVA dejará de saber qué horas están ocupadas allí.`)) return;
        void run("disconnect", async () => {
            await call("/api/integrations/pms", "DELETE");
            setOptions(null);
            await load();
            toast.success(`${label} desconectado`);
        });
    };
    const resolve = (id: string, action: "retry" | "dismiss") => run(id, async () => {
        const r = await call<{ resolved: boolean }>(`/api/integrations/pms/conflicts/${id}`, "POST", { action });
        await load();
        if (!r.resolved) toast.error("Sigue sin coincidir. Corrígela en los dos sitios y pulsa «Ya la corregí».");
    });

    const tokenForm = (
        <div className="space-y-3">
            {!conn && (
                <fieldset>
                    <legend className="text-xs font-bold text-gray-500 mb-1">¿Qué programa usas?</legend>
                    <div className="flex gap-2">
                        {(Object.keys(LABEL) as Provider[]).map((p) => (
                            <label key={p} className={`cursor-pointer rounded-xl border px-4 py-2 text-sm font-bold focus-within:ring-2 focus-within:ring-primary ${provider === p ? "border-primary bg-primary/5 text-primary" : "border-gray-200 text-charcoal"}`}>
                                <input type="radio" name="pms" className="sr-only" checked={provider === p} onChange={() => setProvider(p)} />
                                {LABEL[p]}
                            </label>
                        ))}
                    </div>
                </fieldset>
            )}
            <p className="text-sm text-gray-600">
                En {label}, un administrador entra en Configuración API, pulsa «Agregar cliente» y copia el token. Dale permiso para agendas, citas, pacientes, profesionales y sucursales.
                Si no ves esa opción, pide a {label} que active la API: puede tener un coste aparte.
            </p>
            <div className="flex flex-wrap items-end gap-3">
                <label className="flex-1 min-w-[14rem]">
                    <span className="text-xs font-bold text-gray-500">Token de {label}</span>
                    <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} className={`${field} font-mono`} />
                </label>
                <button type="button" onClick={connect} disabled={!token.trim() || busy !== null} className={primary}>
                    {busy === "connect" && <Loader2 className="h-4 w-4 animate-spin" />} Comprobar y guardar
                </button>
            </div>
        </div>
    );

    return (
        <section className="card-luxury p-6 space-y-5">
            <div className="flex items-start gap-4">
                <div className="p-3 bg-primary/10 rounded-2xl text-primary"><CalendarSync className="h-7 w-7" /></div>
                <div>
                    <h2 className="text-2xl font-black text-charcoal">
                        Dentalink y Medilink
                        <span className="ml-2 align-middle rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">Beta</span>
                    </h2>
                    <p className="text-sm text-gray-500 font-medium">
                        Las citas de WhatsApp se apuntan solas en tu programa, y lo que ya está ocupado allí no se ofrece aquí.
                    </p>
                </div>
            </div>

            {!conn && tokenForm}

            {conn && (
                <>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                        <span className="font-bold text-charcoal">{label}</span>
                        {conn.status === "draft" ? (
                            <span className="text-amber-800 font-bold">Falta emparejar a tu equipo</span>
                        ) : (
                            <span className="text-gray-500">{conn.lastSyncAt ? `Igualado el ${when(conn.lastSyncAt)}` : "Todavía sin igualar"}</span>
                        )}
                        {data.pending > 0 && <span className="text-amber-800 font-bold">{data.pending === 1 ? "1 cita por enviar" : `${data.pending} citas por enviar`}</span>}
                    </div>
                    {conn.lastError && (
                        <p role="alert" className="flex gap-2 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-800">
                            <AlertTriangle className="h-5 w-5 shrink-0" /> {label} {SYNC_ERROR[conn.lastError] ?? SYNC_ERROR.internal}
                        </p>
                    )}
                    {(changingToken || conn.lastError === "auth") && tokenForm}
                </>
            )}

            {conn && options && (
                <div className="space-y-3">
                    <h3 className="text-lg font-black text-charcoal">¿Quién es quién en {label}?</h3>
                    <p className="text-sm text-gray-500">
                        Las citas de quien dejes sin emparejar no se envían a {label}. Los pacientes que no existan allí se crean con su nombre y su teléfono.
                    </p>
                    {data.team.length === 0 && <p className="text-sm text-gray-600">Añade primero a tus profesionales en Equipo.</p>}
                    {data.team.map((p) => (
                        <label key={p.id} className="grid gap-1 sm:grid-cols-2 sm:items-center">
                            <span className="text-sm font-bold text-charcoal">{p.name}</span>
                            <select value={map[p.id] ?? ""} onChange={(e) => setMap((m) => ({ ...m, [p.id]: e.target.value }))} className={field}>
                                <option value="">Sin emparejar</option>
                                {options.professionals.flatMap((e) => choicesFor(e, options.branches).map((b) => (
                                    <option key={`${e.id}:${b.id}`} value={`${e.id}:${b.id}`}>
                                        {options.branches.length > 1 ? `${e.name}, ${b.name}` : e.name}
                                    </option>
                                )))}
                            </select>
                        </label>
                    ))}
                    <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={activate} disabled={busy !== null || !Object.values(map).some(Boolean)} className={primary}>
                            {busy === "activate" && <Loader2 className="h-4 w-4 animate-spin" />} Guardar e igualar agendas
                        </button>
                        {conn.status === "active" && <button type="button" onClick={() => setOptions(null)} className={secondary}>Volver</button>}
                    </div>
                </div>
            )}

            {data.conflicts.length > 0 && (
                <div className="space-y-2">
                    <h3 className="text-lg font-black text-charcoal">Citas que no coinciden</h3>
                    <ul className="divide-y divide-gray-100 rounded-2xl border border-amber-200">
                        {data.conflicts.map((c) => (
                            <li key={c.id} className="flex flex-wrap items-center gap-3 p-4">
                                <div className="flex-1 min-w-[14rem] text-sm">
                                    <p className="font-bold text-charcoal">{c.clientName ?? "Cita borrada"}{c.startTime && `, ${when(c.startTime)}`}</p>
                                    <p className="text-gray-600">{conflictText(c.reason, label)}</p>
                                </div>
                                <button type="button" onClick={() => resolve(c.id, "retry")} disabled={busy !== null} className={secondary}>Volver a enviar</button>
                                <button type="button" onClick={() => resolve(c.id, "dismiss")} disabled={busy !== null} className={secondary}>Ya la corregí</button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {conn && !options && (
                <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={openMapping} disabled={busy !== null} className={conn.status === "draft" ? primary : secondary}>
                        {busy === "map" && <Loader2 className="h-4 w-4 animate-spin" />} Emparejar equipo
                    </button>
                    {conn.status === "active" && (
                        <button type="button" onClick={syncNow} disabled={busy !== null} className={secondary}>
                            {busy === "sync" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Igualar ahora
                        </button>
                    )}
                    {conn.lastError !== "auth" && (
                        <button type="button" onClick={() => setChangingToken((v) => !v)} disabled={busy !== null} className={secondary}>Cambiar token</button>
                    )}
                    <button type="button" onClick={disconnect} disabled={busy !== null} className="rounded-xl border border-red-200 px-3 py-2 text-sm font-bold text-red-700 hover:bg-red-50 disabled:opacity-50">
                        Desconectar
                    </button>
                </div>
            )}
        </section>
    );
}
