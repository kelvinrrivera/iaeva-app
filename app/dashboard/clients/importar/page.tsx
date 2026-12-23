"use client";

/**
 * Traer pacientes y citas de otro programa: subir el fichero, revisar y confirmar.
 * Nada se guarda hasta el último paso.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, Upload } from "lucide-react";
import {
    decodeCsv, FIELDS, guessMapping, parseCsv, toRows,
    type ImportField, type ImportKind, type ImportRow, type Mapping,
} from "@/lib/import/csv";

interface RowResult { line: number; status: "ok" | "exists" | "error"; message?: string; startsAt?: string }
interface Named { id: string; name: string }

const LABEL: Record<ImportField, string> = {
    name: "Nombre", lastName: "Apellidos", phone: "Teléfono", email: "Correo",
    date: "Fecha", time: "Hora", service: "Servicio", professional: "Profesional",
};
const REQUIRED: Record<ImportKind, ImportField[]> = {
    patients: ["name", "phone"],
    appointments: ["date", "name", "phone"],
};
const BATCH: Record<ImportKind, number> = { patients: 500, appointments: 25 };
const MAX_BYTES = 5_000_000;
const MAX_SHOWN = 100;

export default function ImportPage() {
    const [kind, setKind] = useState<ImportKind>("patients");
    const [table, setTable] = useState<string[][] | null>(null);
    const [fileName, setFileName] = useState("");
    const [mapping, setMapping] = useState<Mapping>({});
    const [services, setServices] = useState<Named[]>([]);
    const [team, setTeam] = useState<Named[]>([]);
    const [timezone, setTimezone] = useState<string>();
    const [serviceId, setServiceId] = useState("");
    const [professionalId, setProfessionalId] = useState("");
    const [results, setResults] = useState<RowResult[] | null>(null);
    const [done, setDone] = useState(false);
    const [progress, setProgress] = useState<number | null>(null);
    const [error, setError] = useState("");

    useEffect(() => {
        fetch("/api/shop", { credentials: "include" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
                setServices(d?.services ?? []);
                setTeam(d?.professionals ?? []);
                setTimezone(d?.timezone || undefined);
            })
            .catch(() => undefined);
    }, []);

    const rows = useMemo<ImportRow[]>(() => (table ? toRows(table, mapping) : []), [table, mapping]);
    const missing = REQUIRED[kind].filter((f) => mapping[f] === undefined);
    const count = (s: RowResult["status"]) => results?.filter((r) => r.status === s).length ?? 0;
    const byLine = useMemo(() => new Map(rows.map((r) => [r.line, r])), [rows]);

    const reset = () => { setResults(null); setDone(false); setError(""); };

    const load = async (file: File | undefined) => {
        reset();
        setTable(null);
        if (!file) return;
        if (/\.(xlsx?|ods|numbers)$/i.test(file.name)) {
            setError("Es un fichero de Excel. Ábrelo, elige «Guardar como» y el formato CSV, y sube ese fichero.");
            return;
        }
        if (file.size > MAX_BYTES) { setError("El fichero pesa más de 5 MB. Divídelo en varios."); return; }
        const parsed = parseCsv(decodeCsv(new Uint8Array(await file.arrayBuffer())));
        if (parsed.length < 2) { setError("El fichero no tiene filas. La primera línea debe llevar el nombre de las columnas."); return; }
        setFileName(file.name);
        setTable(parsed);
        setMapping(guessMapping(parsed[0], kind));
    };

    const changeKind = (k: ImportKind) => {
        setKind(k);
        reset();
        if (table) setMapping(guessMapping(table[0], k));
    };

    const run = async (dryRun: boolean) => {
        setError("");
        setProgress(0);
        // Al importar solo se mandan las filas que pasaron la revisión.
        const okLines = new Set(results?.filter((r) => r.status === "ok").map((r) => r.line));
        const pending = dryRun ? rows : rows.filter((r) => okLines.has(r.line));
        const collected: RowResult[] = dryRun ? [] : (results ?? []).filter((r) => r.status !== "ok");
        try {
            for (let i = 0; i < pending.length; i += BATCH[kind]) {
                const res = await fetch("/api/import", {
                    method: "POST",
                    credentials: "include",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        kind, dryRun, rows: pending.slice(i, i + BATCH[kind]),
                        defaultServiceId: serviceId, defaultProfessionalId: professionalId,
                    }),
                });
                const data = await res.json().catch(() => null);
                if (!res.ok || !data?.results) throw new Error(data?.error || `HTTP ${res.status}`);
                collected.push(...data.results);
                setProgress(Math.round((Math.min(i + BATCH[kind], pending.length) / pending.length) * 100));
            }
            setResults(collected.sort((a, b) => a.line - b.line));
            setDone(!dryRun);
        } catch (e) {
            setError(dryRun
                ? `No se pudo revisar el fichero: ${e instanceof Error ? e.message : "error"}`
                : "La importación se cortó a medias. Vuelve a pulsar «Importar»: lo que ya entró no se duplica.");
        } finally {
            setProgress(null);
        }
    };

    const what = kind === "patients" ? "pacientes" : "citas";
    const select = "w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm";
    const primary = "inline-flex items-center gap-2 bg-primary text-white px-6 py-3 rounded-xl font-bold disabled:opacity-40";

    return (
        <div className="space-y-6 max-w-4xl">
            <div>
                <Link href="/dashboard/clients" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-charcoal">
                    <ArrowLeft className="h-4 w-4" /> Volver a la lista
                </Link>
                <h1 className="text-2xl font-black text-charcoal mt-2">Importar desde otro programa</h1>
                <p className="text-gray-500">Sube el listado que exporta tu programa actual. Lo revisas antes de guardar nada.</p>
            </div>

            <section className="bg-white rounded-xl border border-gray-200 p-6 space-y-4">
                <fieldset className="flex flex-wrap gap-2" disabled={progress !== null}>
                    <legend className="text-sm font-bold text-charcoal mb-2">¿Qué quieres traer?</legend>
                    {(["patients", "appointments"] as const).map((k) => (
                        <button
                            key={k}
                            type="button"
                            aria-pressed={kind === k}
                            onClick={() => changeKind(k)}
                            className={`px-4 py-2 rounded-xl font-bold text-sm border ${kind === k ? "bg-primary text-white border-primary" : "border-gray-200 text-gray-600"}`}
                        >
                            {k === "patients" ? "Pacientes" : "Citas futuras"}
                        </button>
                    ))}
                </fieldset>
                {kind === "patients" ? (
                    <p className="text-sm text-gray-600">
                        Traemos nombre, teléfono y correo. No subas datos médicos: IAEVA no guarda historia clínica.
                        Nadie recibe mensajes por estar en la lista, y el permiso para mensajes de seguimiento se pide aparte.
                    </p>
                ) : (
                    <p className="text-sm text-gray-600">
                        Importar no avisa a nadie, pero estas citas sí recibirán los recordatorios que tengas activados.
                        Si tu programa actual también los envía, apágalos en uno de los dos.
                    </p>
                )}
                <label className="flex flex-col items-center gap-2 border-2 border-dashed border-gray-300 rounded-xl p-8 cursor-pointer hover:border-primary focus-within:border-primary">
                    <Upload className="h-6 w-6 text-gray-400" aria-hidden="true" />
                    <span className="font-bold text-charcoal">{fileName && table ? fileName : "Elige un fichero CSV"}</span>
                    <span className="text-xs text-gray-500">{table ? `${table.length - 1} filas` : "Desde Excel: «Guardar como» y formato CSV"}</span>
                    <input type="file" accept=".csv,.txt,.tsv,text/csv" className="sr-only" disabled={progress !== null}
                        onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ""; }} />
                </label>
            </section>

            {error && (
                <p role="alert" className="flex gap-2 p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
                    <AlertCircle className="h-5 w-5 shrink-0" /> {error}
                </p>
            )}

            {table && !done && (
                <section className="bg-white rounded-xl border border-gray-200 p-6 space-y-4">
                    <h2 className="font-bold text-charcoal">Qué columna es cada dato</h2>
                    <div className="grid sm:grid-cols-2 gap-4">
                        {FIELDS[kind].map((f) => (
                            <label key={f} className="text-sm text-gray-700 space-y-1">
                                <span>{LABEL[f]}{REQUIRED[kind].includes(f) ? "" : " (opcional)"}</span>
                                <select
                                    className={select}
                                    value={mapping[f] ?? ""}
                                    disabled={progress !== null}
                                    onChange={(e) => {
                                        const next = { ...mapping };
                                        if (e.target.value === "") delete next[f]; else next[f] = Number(e.target.value);
                                        setMapping(next);
                                        reset();
                                    }}
                                >
                                    <option value="">No está en el fichero</option>
                                    {table[0].map((h, i) => <option key={i} value={i}>{h || `Columna ${i + 1}`}</option>)}
                                </select>
                            </label>
                        ))}
                        {kind === "appointments" && (
                            <>
                                <label className="text-sm text-gray-700 space-y-1">
                                    <span>Si no reconocemos el servicio, usar</span>
                                    <select className={select} value={serviceId} disabled={progress !== null} onChange={(e) => { setServiceId(e.target.value); reset(); }}>
                                        <option value="">Ninguno: marcar como error</option>
                                        {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                                    </select>
                                </label>
                                <label className="text-sm text-gray-700 space-y-1">
                                    <span>Si no reconocemos al profesional, usar</span>
                                    <select className={select} value={professionalId} disabled={progress !== null} onChange={(e) => { setProfessionalId(e.target.value); reset(); }}>
                                        <option value="">Ninguno: marcar como error</option>
                                        {team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                                    </select>
                                </label>
                            </>
                        )}
                    </div>
                    {missing.length > 0 && (
                        <p className="text-sm text-amber-700">Falta indicar: {missing.map((f) => LABEL[f].toLowerCase()).join(", ")}.</p>
                    )}
                    {!results && (
                        <button type="button" className={primary} disabled={missing.length > 0 || progress !== null} onClick={() => run(true)}>
                            {progress !== null && <Loader2 className="h-4 w-4 animate-spin" />}
                            {progress !== null ? `Revisando… ${progress} %` : "Revisar"}
                        </button>
                    )}
                </section>
            )}

            {results && (
                <section className="bg-white rounded-xl border border-gray-200 p-6 space-y-4" aria-live="polite">
                    <h2 className="flex items-center gap-2 font-bold text-charcoal">
                        {done && <CheckCircle2 className="h-5 w-5 text-emerald-600" />}
                        {done ? `${count("ok")} ${what} en IAEVA` : `${count("ok")} ${what} listas para importar`.replace("pacientes listas", "pacientes listos")}
                    </h2>
                    <p className="text-sm text-gray-600">
                        {count("exists")} ya estaban o están repetidas · {count("error")} con errores, que no se importan
                    </p>
                    {!done && count("ok") > 0 && (
                        <button type="button" className={primary} disabled={progress !== null} onClick={() => run(false)}>
                            {progress !== null && <Loader2 className="h-4 w-4 animate-spin" />}
                            {progress !== null ? `Importando… ${progress} %` : `Importar ${count("ok")} ${what}`}
                        </button>
                    )}
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm text-left">
                            <thead className="text-gray-500 border-b border-gray-200">
                                <tr><th className="py-2 pr-4">Fila</th><th className="pr-4">Nombre</th>{kind === "appointments" && <th className="pr-4">Cita</th>}<th>Resultado</th></tr>
                            </thead>
                            <tbody>
                                {/* Los errores primero: es lo que hay que mirar. */}
                                {[...results].sort((a, b) => Number(b.status === "error") - Number(a.status === "error")).slice(0, MAX_SHOWN).map((r) => (
                                    <tr key={r.line} className="border-b border-gray-100">
                                        <td className="py-2 pr-4 text-gray-500">{r.line}</td>
                                        <td className="pr-4">{byLine.get(r.line)?.name ?? "—"}</td>
                                        {kind === "appointments" && (
                                            <td className="pr-4">{r.startsAt ? new Date(r.startsAt).toLocaleString("es", { dateStyle: "full", timeStyle: "short", timeZone: timezone }) : "—"}</td>
                                        )}
                                        <td className={r.status === "error" ? "text-red-700" : r.status === "exists" ? "text-gray-500" : "text-emerald-700"}>
                                            {r.message ?? (done ? "Importada" : "Correcta")}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {results.length > MAX_SHOWN && <p className="text-xs text-gray-500">Se muestran {MAX_SHOWN} de {results.length} filas.</p>}
                </section>
            )}
        </div>
    );
}
