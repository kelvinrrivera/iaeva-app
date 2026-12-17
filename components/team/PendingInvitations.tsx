"use client";

/** Invitaciones sin aceptar: reenviar por otro canal o anular. */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { formatPhoneDisplay } from "@/lib/phone";
import { roleLabel, type TeamInvitationView } from "@/lib/team/invitation-shared";
import LocalTime from "@/components/ui/LocalTime";
import InviteChannels from "./InviteChannels";

const CHANNEL_LABEL: Record<string, string> = {
    whatsapp_manual: "tu WhatsApp",
    whatsapp_auto: "el WhatsApp de la clínica",
    email: "email",
    link: "enlace copiado",
};

export default function PendingInvitations({ refreshKey }: { refreshKey: number }) {
    const [items, setItems] = useState<TeamInvitationView[]>([]);
    const [shopName, setShopName] = useState("");
    const [loading, setLoading] = useState(true);
    const [openId, setOpenId] = useState<string | null>(null);
    const [revoking, setRevoking] = useState<string | null>(null);

    const load = async () => {
        try {
            const res = await fetch("/api/team/invitations", { credentials: "include" });
            if (!res.ok) return;
            const data = await res.json();
            setItems(data.invitations ?? []);
            setShopName(data.shopName ?? "");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        load();
    }, [refreshKey]);

    const revoke = async (id: string) => {
        if (!confirm("¿Anular esta invitación? El enlace dejará de funcionar.")) return;
        setRevoking(id);
        await fetch(`/api/team/invitations/${id}`, { method: "DELETE", credentials: "include" }).catch(() => {});
        setRevoking(null);
        load();
    };

    if (loading || items.length === 0) return null;

    return (
        <section className="card-luxury p-6" aria-labelledby="pending-invitations">
            <h2 id="pending-invitations" className="text-lg font-black text-charcoal">Invitaciones pendientes</h2>
            <p className="text-sm text-gray-500 mt-1">Aparecen aquí hasta que la persona crea su acceso.</p>
            <ul className="mt-4 divide-y divide-gray-100">
                {items.map((inv) => (
                    <li key={inv.id} className="py-4">
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                            <div>
                                <p className="font-bold text-charcoal">
                                    {inv.name || "Sin nombre"} <span className="text-xs font-semibold text-gray-500">· {roleLabel(inv.role)}</span>
                                </p>
                                <p className="text-xs text-gray-500">
                                    {[inv.phone && formatPhoneDisplay(inv.phone), inv.email].filter(Boolean).join(" · ") || "Sin contacto"}
                                </p>
                                <p className={`text-xs mt-1 ${inv.status === "expired" ? "text-amber-600 font-semibold" : "text-gray-400"}`}>
                                    {inv.status === "expired" ? (
                                        "Caducada: reenvíala para renovarla"
                                    ) : inv.lastSentAt ? (
                                        <>Enviada por {CHANNEL_LABEL[inv.lastChannel ?? ""] ?? "enlace"} · caduca el <LocalTime date={inv.expiresAt!} options={{ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }} /></>
                                    ) : (
                                        "Aún sin enviar"
                                    )}
                                </p>
                            </div>
                            <div className="flex gap-2">
                                <button
                                    onClick={() => setOpenId(openId === inv.id ? null : inv.id)}
                                    className="px-4 py-2 rounded-xl bg-charcoal text-white text-xs font-bold hover:bg-black"
                                    aria-expanded={openId === inv.id}
                                >
                                    {inv.lastSentAt || inv.status === "expired" ? "Reenviar" : "Enviar"}
                                </button>
                                <button
                                    onClick={() => revoke(inv.id)}
                                    disabled={revoking === inv.id}
                                    className="px-4 py-2 rounded-xl border-2 border-gray-200 text-xs font-bold text-gray-600 hover:text-red-600 hover:border-red-200"
                                >
                                    {revoking === inv.id ? <Loader2 className="h-3 w-3 animate-spin" /> : "Anular"}
                                </button>
                            </div>
                        </div>
                        {openId === inv.id && (
                            <div className="mt-3 max-w-md">
                                <InviteChannels
                                    invitation={inv}
                                    shopName={shopName}
                                    onSent={(updated) => setItems((xs) => xs.map((x) => (x.id === updated.id ? updated : x)))}
                                />
                            </div>
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
}
