"use client";

/**
 * Ajustes → Integraciones: claves de API y avisos (webhooks) para que el proveedor del
 * software de gestión de la clínica conecte su sistema con IAEVA.
 */

import { useCallback, useEffect, useState } from "react";
import {
    Plug, KeyRound, Copy, Check, Trash2, Loader2, Send, BookOpen, AlertTriangle, Webhook, Plus,
} from "lucide-react";
import { useToast } from "@/contexts/ToastContext";
import PmsCard from "./PmsCard";

interface ApiKeyView {
    id: string; name: string; prefix: string; scopes: string[];
    createdAt: string; lastUsedAt: string | null; revokedAt: string | null;
}
interface EndpointView {
    id: string; url: string; events: string[]; description: string | null;
    status: "active" | "paused" | "disabled"; consecutive_failures: number; created_at: string;
}
interface DeliveryView {
    id: string; endpointId: string; eventType: string; status: string; attempts: number;
    lastStatusCode: number | null; lastError: string | null; createdAt: string;
}

const DOCS_URL = "https://app.iaeva.com/developers";

const fmt = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" }) : "Nunca";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, {
        credentials: "include",
        ...init,
        headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const msg = data?.error?.message ?? (res.status === 403 ? "Solo los administradores de la clínica pueden gestionar integraciones." : "No se pudo completar la acción.");
        throw new Error(msg);
    }
    return data as T;
}

function CopyField({ value, label }: { value: string; label: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <div>
            <p className="text-xs font-bold text-gray-500 mb-1">{label}</p>
            <div className="flex items-stretch gap-2">
                <code className="flex-1 min-w-0 break-all rounded-xl bg-slate-900 text-slate-100 px-3 py-2.5 text-xs font-mono">{value}</code>
                <button
                    type="button"
                    onClick={async () => {
                        await navigator.clipboard.writeText(value);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                    }}
                    className="shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-gray-200 px-3 text-xs font-bold text-charcoal hover:bg-gray-50"
                >
                    {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                    {copied ? "Copiado" : "Copiar"}
                </button>
            </div>
        </div>
    );
}

function OnceNotice({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
    return (
        <div className="rounded-2xl border-2 border-amber-200 bg-amber-50 p-4 space-y-3">
            <div className="flex gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
                <p className="text-sm font-bold text-amber-900">
                    Cópialo ahora y envíaselo a tu proveedor por un canal seguro. Por seguridad no se volverá a mostrar.
                </p>
            </div>
            {children}
            <button type="button" onClick={onClose} className="text-xs font-bold text-amber-800 underline underline-offset-2">
                Ya lo he guardado
            </button>
        </div>
    );
}

export default function IntegrationsTab({ clinicName }: { clinicName?: string }) {
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [forbidden, setForbidden] = useState<string | null>(null);
    const [keys, setKeys] = useState<ApiKeyView[]>([]);
    const [endpoints, setEndpoints] = useState<EndpointView[]>([]);
    const [deliveries, setDeliveries] = useState<DeliveryView[]>([]);

    const [keyName, setKeyName] = useState("");
    const [readOnly, setReadOnly] = useState(false);
    const [newKey, setNewKey] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const [url, setUrl] = useState("");
    const [newSecret, setNewSecret] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const [k, w] = await Promise.all([
                call<{ keys: ApiKeyView[] }>("/api/integrations/keys"),
                call<{ endpoints: EndpointView[]; deliveries: DeliveryView[] }>("/api/integrations/webhooks"),
            ]);
            setKeys(k.keys);
            setEndpoints(w.endpoints);
            setDeliveries(w.deliveries);
        } catch (e) {
            setForbidden(e instanceof Error ? e.message : "No disponible");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { void load(); }, [load]);

    const createKey = async () => {
        setBusy("key");
        try {
            const r = await call<{ secret: string }>("/api/integrations/keys", {
                method: "POST",
                body: JSON.stringify({ name: keyName, scopes: readOnly ? ["read"] : ["read", "write"] }),
            });
            setNewKey(r.secret);
            setKeyName("");
            setReadOnly(false);
            await load();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "No se pudo crear la clave");
        } finally {
            setBusy(null);
        }
    };

    const revokeKey = async (k: ApiKeyView) => {
        if (!confirm(`¿Revocar la clave «${k.name}»? El sistema que la use dejará de conectarse al momento.`)) return;
        setBusy(k.id);
        try {
            await call(`/api/integrations/keys/${k.id}`, { method: "DELETE" });
            toast.success("Clave revocada");
            await load();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "No se pudo revocar");
        } finally {
            setBusy(null);
        }
    };

    const addEndpoint = async () => {
        setBusy("endpoint");
        try {
            const r = await call<{ secret: string }>("/api/integrations/webhooks", {
                method: "POST",
                body: JSON.stringify({ url: url.trim() }),
            });
            setNewSecret(r.secret);
            setUrl("");
            await load();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "No se pudo añadir");
        } finally {
            setBusy(null);
        }
    };

    const testEndpoint = async (ep: EndpointView) => {
        setBusy(ep.id);
        try {
            const r = await call<{ ok: boolean; statusCode: number | null; error: string | null }>(
                `/api/integrations/webhooks/${ep.id}/test`, { method: "POST" },
            );
            if (r.ok) toast.success(`Aviso de prueba entregado (HTTP ${r.statusCode})`);
            else toast.error(`No se entregó: ${r.error ?? "sin respuesta"}`);
            await load();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "No se pudo probar");
        } finally {
            setBusy(null);
        }
    };

    const toggleEndpoint = async (ep: EndpointView) => {
        setBusy(ep.id);
        try {
            await call(`/api/integrations/webhooks/${ep.id}`, {
                method: "PATCH",
                body: JSON.stringify({ active: ep.status !== "active" }),
            });
            await load();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "No se pudo cambiar");
        } finally {
            setBusy(null);
        }
    };

    const deleteEndpoint = async (ep: EndpointView) => {
        if (!confirm(`¿Eliminar el aviso a ${ep.url}?`)) return;
        setBusy(ep.id);
        try {
            await call(`/api/integrations/webhooks/${ep.id}`, { method: "DELETE" });
            await load();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "No se pudo eliminar");
        } finally {
            setBusy(null);
        }
    };

    const providerMessage =
        `Hola. En ${clinicName || "nuestra clínica"} usamos IAEVA para atender a los pacientes por WhatsApp y reservar citas. ` +
        `Queremos que IAEVA y vuestro sistema compartan la agenda. IAEVA ofrece una API REST documentada para que lo conectéis vosotros: ` +
        `${DOCS_URL}\n\n` +
        `Con ella podéis enviar a IAEVA las citas que se crean en vuestro sistema, recibir al instante (webhooks) las que se reservan por WhatsApp ` +
        `y consultar pacientes, servicios y disponibilidad. Os enviaremos la clave de acceso por un canal seguro.`;

    if (loading) {
        return <div className="card-luxury p-10 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
    }
    if (forbidden) {
        return <div className="card-luxury p-6 text-sm font-medium text-gray-600">{forbidden}</div>;
    }

    const activeKeys = keys.filter((k) => !k.revokedAt);
    const revokedKeys = keys.filter((k) => k.revokedAt);

    return (
        <div className="space-y-6">
            <PmsCard />

            {/* ── Qué es ─────────────────────────────────────────────────── */}
            <div className="card-luxury p-6 space-y-4">
                <div className="flex items-center gap-4">
                    <div className="p-3 bg-primary/10 rounded-2xl text-primary"><Plug className="h-7 w-7" /></div>
                    <div>
                        <h2 className="text-2xl font-black text-charcoal">Conecta tu software de gestión</h2>
                        <p className="text-sm text-gray-500 font-medium">
                            Comparte la agenda entre IAEVA y el programa que ya usa tu clínica.
                        </p>
                    </div>
                </div>
                <p className="text-sm text-gray-600 leading-relaxed">
                    No necesitas que tu proveedor te dé acceso a su sistema: IAEVA tiene una API pública y es tu proveedor quien la conecta.
                    Las citas que se reservan por WhatsApp aparecerán en tu programa y las que crees allí dejarán de ofrecerse por WhatsApp.
                </p>
                <ol className="text-sm text-gray-700 space-y-1.5 list-decimal pl-5">
                    <li>Envía a tu proveedor el mensaje de abajo.</li>
                    <li>Crea una clave de API y pásasela por un canal seguro (no por un grupo de WhatsApp).</li>
                    <li>Tu proveedor registrará aquí la dirección donde quiere recibir los avisos, o te pedirá que la añadas.</li>
                </ol>
                <div>
                    <p className="text-xs font-bold text-gray-500 mb-1">Mensaje para tu proveedor</p>
                    <textarea
                        readOnly
                        value={providerMessage}
                        rows={6}
                        className="w-full rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700"
                    />
                    <div className="flex flex-wrap gap-2 mt-2">
                        <button
                            type="button"
                            onClick={async () => { await navigator.clipboard.writeText(providerMessage); toast.success("Mensaje copiado"); }}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-primary text-white px-4 py-2 text-sm font-bold"
                        >
                            <Copy className="h-4 w-4" /> Copiar mensaje
                        </button>
                        <a
                            href="/developers"
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 px-4 py-2 text-sm font-bold text-charcoal hover:bg-gray-50"
                        >
                            <BookOpen className="h-4 w-4" /> Ver la documentación
                        </a>
                    </div>
                </div>
            </div>

            {/* ── Claves ─────────────────────────────────────────────────── */}
            <div className="card-luxury p-6 space-y-4">
                <div className="flex items-center gap-3">
                    <KeyRound className="h-5 w-5 text-primary" />
                    <h3 className="text-lg font-black text-charcoal">Claves de API</h3>
                </div>
                <p className="text-sm text-gray-500">
                    Cada clave da acceso a la agenda y a los pacientes de la clínica. Crea una por cada sistema que se conecte, para poder revocarla sin afectar a los demás.
                </p>

                {newKey && (
                    <OnceNotice onClose={() => setNewKey(null)}>
                        <CopyField label="Clave de API" value={newKey} />
                    </OnceNotice>
                )}

                {activeKeys.length > 0 && (
                    <ul className="divide-y divide-gray-100 rounded-2xl border border-gray-100">
                        {activeKeys.map((k) => (
                            <li key={k.id} className="flex flex-wrap items-center gap-3 p-4">
                                <div className="flex-1 min-w-[12rem]">
                                    <p className="font-bold text-charcoal text-sm">{k.name}</p>
                                    <p className="text-xs text-gray-500">
                                        <code className="font-mono">{k.prefix}…</code>
                                        {" · "}{k.scopes.includes("write") ? "Lectura y escritura" : "Solo lectura"}
                                        {" · "}Último uso: {fmt(k.lastUsedAt)}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => revokeKey(k)}
                                    disabled={busy === k.id}
                                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
                                >
                                    <Trash2 className="h-3.5 w-3.5" /> Revocar
                                </button>
                            </li>
                        ))}
                    </ul>
                )}

                <div className="flex flex-wrap items-end gap-3">
                    <label className="flex-1 min-w-[14rem]">
                        <span className="text-xs font-bold text-gray-500">Nombre de la clave</span>
                        <input
                            value={keyName}
                            onChange={(e) => setKeyName(e.target.value)}
                            placeholder="p. ej. Programa de gestión de la clínica"
                            maxLength={80}
                            className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm"
                        />
                    </label>
                    <label className="flex items-center gap-2 text-sm text-gray-600 pb-2">
                        <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
                        Solo lectura
                    </label>
                    <button
                        type="button"
                        onClick={createKey}
                        disabled={!keyName.trim() || busy === "key"}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-primary text-white px-4 py-2 text-sm font-bold disabled:opacity-50"
                    >
                        {busy === "key" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                        Crear clave
                    </button>
                </div>

                {revokedKeys.length > 0 && (
                    <p className="text-xs text-gray-400">
                        Revocadas: {revokedKeys.map((k) => `${k.name} (${k.prefix}…)`).join(", ")}
                    </p>
                )}
            </div>

            {/* ── Avisos ─────────────────────────────────────────────────── */}
            <div className="card-luxury p-6 space-y-4">
                <div className="flex items-center gap-3">
                    <Webhook className="h-5 w-5 text-primary" />
                    <h3 className="text-lg font-black text-charcoal">Avisos a tu sistema (webhooks)</h3>
                </div>
                <p className="text-sm text-gray-500">
                    IAEVA avisa a estas direcciones cada vez que se crea, cambia o cancela una cita, o se registra un paciente. Tu proveedor te dirá qué dirección poner.
                </p>

                {newSecret && (
                    <OnceNotice onClose={() => setNewSecret(null)}>
                        <CopyField label="Secreto de firma" value={newSecret} />
                    </OnceNotice>
                )}

                {endpoints.length > 0 && (
                    <ul className="divide-y divide-gray-100 rounded-2xl border border-gray-100">
                        {endpoints.map((ep) => (
                            <li key={ep.id} className="flex flex-wrap items-center gap-3 p-4">
                                <div className="flex-1 min-w-[14rem]">
                                    <p className="font-mono text-xs text-charcoal break-all">{ep.url}</p>
                                    <p className="text-xs mt-1">
                                        {ep.status === "active" && <span className="font-bold text-emerald-700">Activo</span>}
                                        {ep.status === "paused" && <span className="font-bold text-gray-500">En pausa</span>}
                                        {ep.status === "disabled" && (
                                            <span className="font-bold text-red-700">Desactivado tras {ep.consecutive_failures} fallos seguidos</span>
                                        )}
                                        <span className="text-gray-400"> · {ep.events.length ? ep.events.join(", ") : "Todos los eventos"}</span>
                                    </p>
                                </div>
                                <div className="flex gap-2">
                                    <button type="button" onClick={() => testEndpoint(ep)} disabled={busy === ep.id}
                                        className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 px-3 py-1.5 text-xs font-bold text-charcoal hover:bg-gray-50 disabled:opacity-50">
                                        {busy === ep.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Probar
                                    </button>
                                    <button type="button" onClick={() => toggleEndpoint(ep)} disabled={busy === ep.id}
                                        className="rounded-xl border border-gray-200 px-3 py-1.5 text-xs font-bold text-charcoal hover:bg-gray-50 disabled:opacity-50">
                                        {ep.status === "active" ? "Pausar" : "Reactivar"}
                                    </button>
                                    <button type="button" onClick={() => deleteEndpoint(ep)} disabled={busy === ep.id} aria-label="Eliminar"
                                        className="rounded-xl border border-red-200 px-2.5 py-1.5 text-red-700 hover:bg-red-50 disabled:opacity-50">
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}

                <div className="flex flex-wrap items-end gap-3">
                    <label className="flex-1 min-w-[16rem]">
                        <span className="text-xs font-bold text-gray-500">Dirección (https)</span>
                        <input
                            value={url}
                            onChange={(e) => setUrl(e.target.value)}
                            placeholder="https://tu-proveedor.com/webhooks/iaeva"
                            className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono"
                        />
                    </label>
                    <button
                        type="button"
                        onClick={addEndpoint}
                        disabled={!url.trim().startsWith("https://") || busy === "endpoint"}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-primary text-white px-4 py-2 text-sm font-bold disabled:opacity-50"
                    >
                        {busy === "endpoint" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                        Añadir
                    </button>
                </div>

                {deliveries.length > 0 && (
                    <div>
                        <p className="text-xs font-bold text-gray-500 mb-2">Últimos avisos</p>
                        <ul className="text-xs divide-y divide-gray-100 rounded-2xl border border-gray-100">
                            {deliveries.map((d) => (
                                <li key={d.id} className="flex flex-wrap gap-x-3 gap-y-1 px-4 py-2">
                                    <span className="font-mono text-charcoal">{d.eventType}</span>
                                    <span className="text-gray-400">{fmt(d.createdAt)}</span>
                                    <span className={
                                        d.status === "delivered" ? "text-emerald-700 font-bold"
                                            : d.status === "failed" ? "text-red-700 font-bold" : "text-amber-700 font-bold"
                                    }>
                                        {d.status === "delivered" ? "Entregado" : d.status === "failed" ? "Falló" : `Reintentando (${d.attempts})`}
                                    </span>
                                    {d.lastError && d.status !== "delivered" && <span className="text-gray-500">{d.lastError}</span>}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>
        </div>
    );
}
