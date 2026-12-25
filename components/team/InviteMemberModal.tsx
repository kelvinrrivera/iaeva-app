"use client";

/** Invitar a alguien al equipo: primero sus datos, después el canal de envío. */
import { useState } from "react";
import { Loader2, Phone, UserPlus, X } from "lucide-react";
import { phoneExample } from "@/lib/phone";
import type { InvitableRole, TeamInvitationView } from "@/lib/team/invitation-shared";
import InviteChannels from "./InviteChannels";

const inputCls =
    "w-full mt-1 px-4 py-3 rounded-xl border-2 border-gray-200 focus:border-primary focus:ring-0 text-sm font-semibold text-charcoal";
const labelCls = "block text-sm font-semibold text-gray-600";

const RECEPTION_HINT = "Verá tu agenda, la sala de espera, las conversaciones y los datos de contacto. No verá las notas de la ficha, las finanzas ni los ajustes.";

const ROLE_HINT: Record<InvitableRole, string> = {
    PROFESSIONAL: "Ve solo sus citas, sus pacientes y sus conversaciones.",
    RECEPTIONIST: "Agenda de todos, sala de espera, conversaciones y datos de contacto. No ve notas de la ficha, finanzas ni ajustes, y no ocupa plaza de profesional.",
    TEAM_LEADER: "Gestiona la clínica: agenda, pacientes, equipo y analíticas. Sin finanzas ni ajustes.",
    ORG_ADMIN: "Acceso a todo, incluidos plan y facturación.",
};

export default function InviteMemberModal({
    shopCountry,
    receptionOnly = false,
    onClose,
}: {
    shopCountry?: string | null;
    /** Plan Consulta: el único acceso que se añade es el de recepción. */
    receptionOnly?: boolean;
    onClose: (changed: boolean) => void;
}) {
    const [name, setName] = useState("");
    const [phone, setPhone] = useState("");
    const [email, setEmail] = useState("");
    const [role, setRole] = useState<InvitableRole>(receptionOnly ? "RECEPTIONIST" : "PROFESSIONAL");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [created, setCreated] = useState<{ invitation: TeamInvitationView; shopName: string } | null>(null);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        if (name.trim().length < 2) return setError("Escribe el nombre.");
        setBusy(true);
        try {
            const res = await fetch("/api/team/invitations", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ name: name.trim(), role, phone: phone.trim() || null, email: email.trim() || null }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) return setError(data.error || "No se pudo crear la invitación.");
            setCreated({ invitation: data.invitation, shopName: data.shopName });
        } catch {
            setError("Sin conexión. Inténtalo de nuevo.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-charcoal/40 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="invite-title">
            <div className="bg-white rounded-2xl p-8 max-w-md w-full shadow-2xl border border-gray-100 max-h-[90vh] overflow-y-auto">
                <div className="flex items-center justify-between mb-4">
                    <h2 id="invite-title" className="text-xl font-black text-charcoal">
                        {created ? `Envía la invitación a ${created.invitation.name}` : receptionOnly ? "Invitar a recepción" : "Invitar al equipo"}
                    </h2>
                    <button onClick={() => onClose(Boolean(created))} aria-label="Cerrar" className="p-2 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                {created ? (
                    <>
                        <p className="text-sm text-gray-500 mb-4">
                            Elige cómo enviarla. El enlace sirve una sola vez y caduca en 72 horas; puedes reenviarla desde la lista.
                        </p>
                        <InviteChannels
                            invitation={created.invitation}
                            shopName={created.shopName}
                            onSent={(inv) => setCreated({ ...created, invitation: inv })}
                        />
                        <button onClick={() => onClose(true)} className="mt-6 w-full py-3 rounded-xl border-2 border-gray-200 text-sm font-bold text-charcoal hover:bg-gray-50">
                            Listo
                        </button>
                    </>
                ) : (
                    <form onSubmit={submit} className="space-y-4">
                        <p className="text-sm text-gray-500">
                            Le enviaremos un enlace para que cree su acceso. Con el teléfono puedes mandarlo por WhatsApp; con el email, por correo.
                        </p>
                        <label className={labelCls}>
                            Nombre
                            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej: Carlos Rodríguez" autoFocus required />
                        </label>
                        {receptionOnly ? <p className="text-sm text-gray-600">{RECEPTION_HINT}</p> : <label className={labelCls}>
                            Rol
                            <select className={inputCls} value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                                <option value="PROFESSIONAL">Profesional (dentista, terapeuta…)</option>
                                <option value="RECEPTIONIST">Recepción</option>
                                <option value="TEAM_LEADER">Líder de equipo</option>
                                <option value="ORG_ADMIN">Administrador</option>
                            </select>
                            <span className="mt-1.5 block text-xs font-medium text-gray-500">{ROLE_HINT[role]}</span>
                        </label>}
                        <label className={labelCls}>
                            Teléfono (opcional)
                            <span className="relative block">
                                <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 mt-0.5 h-4 w-4 text-gray-400" />
                                <input className={`${inputCls} pl-10`} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={phoneExample(shopCountry ?? undefined)} />
                            </span>
                        </label>
                        <label className={labelCls}>
                            Email (opcional)
                            <input className={inputCls} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="carlos@ejemplo.com" />
                        </label>
                        {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
                        <button type="submit" disabled={busy} className="w-full flex items-center justify-center gap-2 bg-charcoal hover:bg-black text-white py-3 rounded-xl font-black text-sm disabled:opacity-50">
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <><UserPlus className="h-4 w-4" /> Crear invitación</>}
                        </button>
                    </form>
                )}
            </div>
        </div>
    );
}
