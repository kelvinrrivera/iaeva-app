/**
 * POST /api/team/invitations/[id]/send — envía (o reenvía) una invitación por el canal
 * que elija la clínica: link | whatsapp_manual | whatsapp_auto | email.
 *
 * - link y whatsapp_manual los hace el administrador desde su navegador (copiar el
 *   enlace o abrir su WhatsApp); aquí solo se registra el envío.
 * - whatsapp_auto sale del número de la clínica con la plantilla aprobada por Meta.
 *   Nunca cae a texto libre: fuera de la ventana de 24 h Meta lo rechazaría.
 * - email sale por Resend.
 *
 * Cada envío reinicia el plazo de 72 horas, así que reenviar también renueva una
 * invitación caducada.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/database";
import { withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { sendInvitationEmail } from "@/lib/email";
import { sendTemplateByPurpose } from "@/lib/whatsapp/sender";
import {
    computeChannelAvailability,
    loadShopChannelFlags,
    TEAM_INVITATION_PURPOSE,
} from "@/lib/team/invitation-service";
import { INVITATION_CHANNELS, INVITATION_TTL_HOURS, invitationUrl } from "@/lib/team/invitation-shared";
import { serializeInvitation } from "@/lib/team/invitation-serialize";
import { appBaseUrl } from "@/lib/team/app-url";

const bodySchema = z.object({ channel: z.enum(INVITATION_CHANNELS) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        const shopId = authUser.shopId!;
        const { id } = await params;

        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return NextResponse.json({ error: "Canal no válido" }, { status: 400 });
        const { channel } = parsed.data;

        const inv = await db.invitation.findFirst({
            where: { id, shopId },
            include: { shop: { select: { name: true } } },
        });
        if (!inv) return NextResponse.json({ error: "Invitación no encontrada" }, { status: 404 });
        if (inv.isUsed) return NextResponse.json({ error: "Esta invitación ya se aceptó." }, { status: 410 });
        if (inv.revokedAt) return NextResponse.json({ error: "Esta invitación está anulada." }, { status: 410 });

        const flags = await loadShopChannelFlags(db, shopId);
        const availability = computeChannelAvailability(inv, flags)[channel];
        if (!availability.available) {
            return NextResponse.json({ error: availability.reason ?? "Canal no disponible" }, { status: 409 });
        }

        const base = appBaseUrl(request);
        const url = invitationUrl(base, inv.code);

        if (channel === "whatsapp_auto" || channel === "email") {
            const rl = await checkRateLimit(`team-invite-send:${shopId}`, "auth");
            if (!rl.success) return rateLimitResponse();
        }

        if (channel === "whatsapp_auto") {
            const firstName = inv.name?.trim().split(/\s+/)[0] || "hola";
            const sent = await sendTemplateByPurpose({
                shopId,
                to: inv.phone!,
                purpose: TEAM_INVITATION_PURPOSE,
                variables: { "1": firstName, "2": url },
                fallbackText: "",
                strictTemplate: true,
            });
            if (!sent.success) {
                return NextResponse.json(
                    { error: "WhatsApp no aceptó el envío. Prueba con tu propio WhatsApp o copia el enlace." },
                    { status: 502 },
                );
            }
        }

        if (channel === "email") {
            const sent = await sendInvitationEmail({ to: inv.email!, inviteLink: url, shopName: inv.shop.name, role: inv.role });
            if (!sent.ok) {
                return NextResponse.json(
                    { error: "No se pudo enviar el email. Prueba por WhatsApp o copia el enlace." },
                    { status: 502 },
                );
            }
        }

        const updated = await db.invitation.update({
            where: { id: inv.id },
            data: {
                lastChannel: channel,
                lastSentAt: new Date(),
                expiresAt: new Date(Date.now() + INVITATION_TTL_HOURS * 3600 * 1000),
            },
        });
        return NextResponse.json({ invitation: serializeInvitation(updated, base, flags) });
    }, request as any, ["SUPER_ADMIN", "ORG_ADMIN"]);
}
