"use client";

/**
 * Canales para enviar una invitación. La clínica elige entre los disponibles; los que no
 * lo están se muestran desactivados con lo que falta para activarlos.
 */
import { useState } from "react";
import { Check, Copy, Loader2, Mail, MessageCircle, Send } from "lucide-react";
import {
    invitationMessage,
    whatsappClickToChatUrl,
    type InvitationChannel,
    type TeamInvitationView,
} from "@/lib/team/invitation-shared";

const OPTIONS: { channel: InvitationChannel; label: string; hint: string; Icon: typeof Send }[] = [
    { channel: "whatsapp_manual", label: "Enviar desde mi WhatsApp", hint: "Se abre tu WhatsApp con el mensaje escrito.", Icon: MessageCircle },
    { channel: "whatsapp_auto", label: "Enviar por el WhatsApp de la clínica", hint: "Sale automáticamente del número de la clínica.", Icon: Send },
    { channel: "email", label: "Enviar por email", hint: "Le llega un email con el enlace.", Icon: Mail },
    { channel: "link", label: "Copiar enlace", hint: "Pégalo donde quieras.", Icon: Copy },
];

const DONE: Record<InvitationChannel, string> = {
    whatsapp_manual: "Abrimos tu WhatsApp con el mensaje. Pulsa enviar allí.",
    whatsapp_auto: "Invitación enviada por WhatsApp.",
    email: "Invitación enviada por email.",
    link: "Enlace copiado.",
};

export default function InviteChannels({
    invitation,
    shopName,
    onSent,
}: {
    invitation: TeamInvitationView;
    shopName: string;
    onSent?: (inv: TeamInvitationView) => void;
}) {
    const [busy, setBusy] = useState<InvitationChannel | null>(null);
    const [done, setDone] = useState<InvitationChannel | null>(null);
    const [error, setError] = useState<string | null>(null);

    const send = async (channel: InvitationChannel) => {
        setError(null);
        setDone(null);
        const text = invitationMessage({ name: invitation.name, shopName, role: invitation.role, url: invitation.url });

        // Se abre en el mismo clic: después de un await el navegador bloquea la ventana.
        if (channel === "whatsapp_manual") {
            window.open(whatsappClickToChatUrl(invitation.phone, text), "_blank", "noopener");
        }
        if (channel === "link") {
            try {
                await navigator.clipboard.writeText(invitation.url);
            } catch {
                window.prompt("Copia el enlace de la invitación:", invitation.url);
            }
        }

        setBusy(channel);
        try {
            const res = await fetch(`/api/team/invitations/${invitation.id}/send`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ channel }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                setError(data.error || "No se pudo enviar la invitación.");
                return;
            }
            setDone(channel);
            if (data.invitation) onSent?.(data.invitation);
        } catch {
            setError("Sin conexión. Inténtalo de nuevo.");
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className="space-y-2">
            {OPTIONS.map(({ channel, label, hint, Icon }) => {
                const state = invitation.channels[channel];
                return (
                    <button
                        key={channel}
                        type="button"
                        onClick={() => send(channel)}
                        disabled={!state.available || busy !== null}
                        className="w-full flex items-start gap-3 text-left p-3 rounded-xl border-2 border-gray-100 hover:border-primary/40 transition-colors disabled:hover:border-gray-100 disabled:cursor-not-allowed"
                    >
                        <span className={`mt-0.5 ${state.available ? "text-primary" : "text-gray-300"}`}>
                            {busy === channel ? <Loader2 className="h-4 w-4 animate-spin" /> : done === channel ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                        </span>
                        <span>
                            <span className={`block text-sm font-bold ${state.available ? "text-charcoal" : "text-gray-400"}`}>{label}</span>
                            <span className="block text-xs text-gray-500">{state.available ? hint : state.reason}</span>
                        </span>
                    </button>
                );
            })}
            {done && <p role="status" className="text-sm font-semibold text-green-700">{DONE[done]}</p>}
            {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
        </div>
    );
}
