import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { withAuth, type AuthenticatedUser, withAuthAndRole } from '@/lib/auth-middleware';
import { CLINIC_MANAGER_ROLES } from '@/lib/auth/route-roles';
import { sendTemplateByPurpose, sanitizeUserText } from "@/lib/whatsapp/sender";
import { reactivationText } from "@/lib/whatsapp/template-seeder";
import { canContact } from "@/lib/privacy/consent";

/**
 * GET /api/clients/reactivate?name=… — el texto que recibirá el paciente.
 */
export async function GET(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        if (!authUser.shopId) return NextResponse.json({ error: "Shop not found" }, { status: 404 });
        const shop = await db.shop.findUnique({ where: { id: authUser.shopId }, select: { name: true, shopType: true } });
        const name = sanitizeUserText(new URL(request.url).searchParams.get("name"), 80) || "María";
        return NextResponse.json({ text: reactivationText(shop?.name ?? "", shop?.shopType, name) });
    }, request as any);
}

/**
 * POST /api/clients/reactivate
 * Body: { clientIds: string[] }   — one or many
 *
 * Es un mensaje de marketing: solo se envía a quien haya dado permiso
 * (ConsentEvent marketing/whatsapp). Al resto se le omite y se cuenta.
 * Usa la plantilla aprobada si existe; si no, texto libre.
 * Records reactivationSentAt so we don't spam.
 */
export async function POST(request: Request) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        const shopId = authUser.shopId;
        if (!shopId) {
            return NextResponse.json({ error: "Shop not found" }, { status: 404 });
        }

        const body = await request.json();
        const { clientIds } = body;

        if (!Array.isArray(clientIds) || clientIds.length === 0) {
            return NextResponse.json({ error: "clientIds array required" }, { status: 400 });
        }

        const shop = await db.shop.findUnique({
            where: { id: shopId },
            select: { name: true, shopType: true, whatsappEnabled: true },
        });

        if (!shop?.whatsappEnabled) {
            return NextResponse.json(
                { error: "WhatsApp no está conectado en este negocio." },
                { status: 400 }
            );
        }

        const clients = await db.client.findMany({
            where: { id: { in: clientIds }, shopId },
            select: { id: true, name: true, phoneNumber: true },
        });

        if (clients.length === 0) {
            return NextResponse.json({ error: "No se encontró a nadie a quien escribir" }, { status: 404 });
        }

        const decisions = await Promise.all(
            clients.map((c) => canContact(db as never, { shopId }, c.id, "marketing", "whatsapp")),
        );
        const allowed = clients.filter((_, i) => decisions[i].allowed);
        const skippedNoConsent = clients.length - allowed.length;

        const results = await Promise.allSettled(
            allowed.map(async (client) => {
                // Sin nombre guardado queda «Hola, de nuevo.», que se lee natural en la plantilla.
                const clientName = sanitizeUserText(client.name, 80) || "de nuevo";
                const safeShopName = sanitizeUserText(shop.name, 120);

                const result = await sendTemplateByPurpose({
                    shopId,
                    to: client.phoneNumber,
                    purpose: 'reactivation',
                    variables: { '1': clientName },
                    fallbackText: reactivationText(safeShopName, shop.shopType, clientName),
                });

                if (result.success) {
                    await db.client.update({
                        where: { id: client.id },
                        data: { reactivationSentAt: new Date() },
                    });
                }

                return { clientId: client.id, success: result.success, error: result.error };
            })
        );

        const sent = results.filter(r => r.status === "fulfilled" && (r.value as any).success).length;
        const failed = allowed.length - sent;

        return NextResponse.json({ sent, failed, skippedNoConsent, total: clients.length });
    }, request as any, CLINIC_MANAGER_ROLES);
}
