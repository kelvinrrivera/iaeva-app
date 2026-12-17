"use client";

/**
 * Aceptar una invitación de equipo.
 *
 * El orden importa: primero se acepta la invitación y después se sincroniza el perfil
 * (/api/auth/profile). Ese endpoint crea una clínica nueva a quien no tiene ninguna; si
 * se llamara antes, el invitado acabaría con una clínica propia en vez de en la que lo
 * invitó, que es justo el fallo que esto corrige.
 */
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";

type Props = {
    code: string;
    invitedName: string;
    lockedEmail: string | null;
    sessionEmail: string | null;
};

const inputCls =
    "w-full mt-1 px-4 py-3 rounded-xl border-2 border-gray-200 focus:border-primary focus:ring-0 text-sm font-semibold text-charcoal disabled:bg-gray-50 disabled:text-gray-500";
const buttonCls =
    "w-full flex items-center justify-center gap-2 bg-charcoal hover:bg-black text-white py-3 rounded-xl font-bold text-sm transition-colors disabled:opacity-50";

async function finishAndEnter() {
    const profile = await fetch("/api/auth/profile", { method: "POST", credentials: "include" })
        .then((r) => r.json())
        .catch(() => null);
    window.location.assign(typeof profile?.home === "string" ? profile.home : "/dashboard");
}

async function acceptWithSession(code: string): Promise<string | null> {
    const res = await fetch("/api/team/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ code }),
    });
    if (res.ok || res.status === 409) return null; // 409: ya es miembro; entra igual.
    const data = await res.json().catch(() => ({}));
    return data.error || "No se pudo aceptar la invitación.";
}

export default function InvitationAccept({ code, invitedName, lockedEmail, sessionEmail }: Props) {
    const [mode, setMode] = useState<"create" | "login">("create");
    const [name, setName] = useState(invitedName);
    const [email, setEmail] = useState(lockedEmail ?? "");
    const [password, setPassword] = useState("");
    const [confirm, setConfirm] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    if (sessionEmail) {
        const wrongAccount = lockedEmail && lockedEmail.toLowerCase() !== sessionEmail.toLowerCase();
        return (
            <div className="mt-6 space-y-4">
                <p className="text-sm text-gray-600">
                    Has iniciado sesión como <strong>{sessionEmail}</strong>.
                </p>
                {wrongAccount ? (
                    <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3">
                        Esta invitación es para {lockedEmail}. Cierra sesión y entra con esa cuenta.
                    </p>
                ) : (
                    <button
                        className={buttonCls}
                        disabled={busy}
                        onClick={async () => {
                            setBusy(true);
                            setError(null);
                            const err = await acceptWithSession(code);
                            if (err) {
                                setError(err);
                                setBusy(false);
                                return;
                            }
                            await finishAndEnter();
                        }}
                    >
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Aceptar y entrar"}
                    </button>
                )}
                {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
                <button
                    className="text-sm font-semibold text-primary hover:underline"
                    onClick={async () => {
                        await supabase.auth.signOut();
                        window.location.reload();
                    }}
                >
                    Usar otra cuenta
                </button>
            </div>
        );
    }

    const submitCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        if (password !== confirm) return setError("Las contraseñas no coinciden.");
        if (password.length < 8) return setError("La contraseña debe tener al menos 8 caracteres.");
        setBusy(true);
        try {
            const res = await fetch("/api/team/invitations/register", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ code, name, email, password }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.status === 409 && data.code === "email_exists") {
                setMode("login");
                setPassword("");
                setConfirm("");
                setNotice(data.error);
                return;
            }
            if (!res.ok) return setError(data.error || "No se pudo crear tu acceso.");
            const { error: signErr } = await supabase.auth.signInWithPassword({ email, password });
            if (signErr) {
                setMode("login");
                setNotice("Tu acceso está creado. Inicia sesión para entrar.");
                return;
            }
            await finishAndEnter();
        } catch {
            setError("Sin conexión. Inténtalo de nuevo.");
        } finally {
            setBusy(false);
        }
    };

    const submitLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setBusy(true);
        try {
            const { error: signErr } = await supabase.auth.signInWithPassword({ email, password });
            if (signErr) {
                return setError(
                    signErr.message === "Email not confirmed"
                        ? "Confirma tu email antes de entrar. Revisa tu bandeja de entrada."
                        : "Email o contraseña incorrectos.",
                );
            }
            const err = await acceptWithSession(code);
            if (err) return setError(err);
            await finishAndEnter();
        } catch {
            setError("Sin conexión. Inténtalo de nuevo.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="mt-6">
            <div className="grid grid-cols-2 gap-1 p-1 bg-gray-100 rounded-xl text-sm font-semibold" role="tablist">
                {(["create", "login"] as const).map((m) => (
                    <button
                        key={m}
                        role="tab"
                        aria-selected={mode === m}
                        onClick={() => {
                            setMode(m);
                            setError(null);
                        }}
                        className={`py-2 rounded-lg transition-colors ${mode === m ? "bg-white text-charcoal shadow-sm" : "text-gray-500"}`}
                    >
                        {m === "create" ? "Crear mi acceso" : "Ya tengo cuenta"}
                    </button>
                ))}
            </div>

            {notice && <p className="mt-4 text-sm text-primary bg-primary/5 rounded-xl p-3">{notice}</p>}

            <form onSubmit={mode === "create" ? submitCreate : submitLogin} className="mt-4 space-y-4">
                {mode === "create" && (
                    <label className="block text-sm font-semibold text-gray-600">
                        Tu nombre
                        <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoComplete="name" />
                    </label>
                )}
                <label className="block text-sm font-semibold text-gray-600">
                    Email
                    <input
                        className={inputCls}
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        disabled={Boolean(lockedEmail)}
                        required
                        autoComplete="email"
                    />
                </label>
                <label className="block text-sm font-semibold text-gray-600">
                    Contraseña
                    <input
                        className={inputCls}
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        minLength={mode === "create" ? 8 : undefined}
                        autoComplete={mode === "create" ? "new-password" : "current-password"}
                    />
                </label>
                {mode === "create" && (
                    <label className="block text-sm font-semibold text-gray-600">
                        Repite la contraseña
                        <input className={inputCls} type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required autoComplete="new-password" />
                    </label>
                )}
                {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
                <button type="submit" className={buttonCls} disabled={busy}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : mode === "create" ? "Crear acceso y entrar" : "Entrar y aceptar"}
                </button>
            </form>
        </div>
    );
}
