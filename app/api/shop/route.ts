import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { withAuth, withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";
import type { Role } from "@prisma/client";
import { resolveShopLocale } from "@/lib/localization/countries";
import { normalizePhone, phoneExample } from "@/lib/phone";
import { ownProfessionalIds, professionalScope } from "@/lib/auth/scope";
import { toShopResponse, toStaffShopResponse } from "@/lib/security/shop-secrets";

/**
 * GET /api/shop
 * Get the authenticated user's shop information
 */
export async function GET(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const shopId = authUser.shopId; // 🔒 SECURITY: User's shop ID

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            const shop = await db.shop.findUnique({
                where: { id: shopId }, // 🔒 SECURITY: Only user's shop
                include: {
                    services: {
                        orderBy: { createdAt: "asc" }
                    },
                    professionals: {
                        // Un profesional solo se ve a sí mismo: es su agenda y su horario.
                        where: professionalScope(await ownProfessionalIds(db, authUser)),
                        orderBy: { createdAt: "asc" }
                    },
                }
            });

            if (!shop) {
                return NextResponse.json(
                    { error: "Shop not found" },
                    { status: 404 }
                );
            }

            const staff = authUser.role === 'PROFESSIONAL' || authUser.role === 'RECEPTIONIST';
            return NextResponse.json(staff ? toStaffShopResponse(shop as never) : toShopResponse(shop));
        } catch (error) {
            console.error("Fetch Shop Error:", error);
            return NextResponse.json(
                { error: "Failed to fetch shop settings" },
                { status: 500 }
            );
        }
    }, request as any);
}

/**
 * PUT /api/shop
 * Update the authenticated user's shop information
 * Requires: ORG_ADMIN role
 * Security: Only ORG_ADMIN can update shop settings
 */
export async function PUT(request: Request) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const shopId = authUser.shopId; // 🔒 SECURITY: User's shop ID

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            const data = await request.json();

            // País, zona horaria y moneda: solo países abiertos y combinaciones coherentes.
            const current = await db.shop.findUnique({
                where: { id: shopId },
                select: { country: true, timezone: true, currency: true },
            });
            if (!current) {
                return NextResponse.json({ error: "Shop not found" }, { status: 404 });
            }
            const touchesLocale = data.country !== undefined || data.timezone !== undefined || data.currency !== undefined;
            const locale = resolveShopLocale(data, current);
            if (touchesLocale && !locale.ok) {
                return NextResponse.json({ error: locale.error }, { status: 400 });
            }
            const country = locale.ok ? locale.data.country : current.country;

            // El teléfono de alertas del dueño recibe mensajes de WhatsApp: mismo formato
            // que los pacientes, con el prefijo del país si no se escribió.
            let ownerNotificationPhone: string | null | undefined;
            if (data.ownerNotificationPhone !== undefined) {
                if (!data.ownerNotificationPhone) {
                    ownerNotificationPhone = null;
                } else {
                    ownerNotificationPhone = normalizePhone(String(data.ownerNotificationPhone), country);
                    if (!ownerNotificationPhone) {
                        return NextResponse.json(
                            { error: `El teléfono de notificaciones no es válido. Ejemplo: ${phoneExample(country)}` },
                            { status: 400 }
                        );
                    }
                }
            }

            const updatedShop = await db.shop.update({
                where: { id: shopId }, // 🔒 SECURITY: Only user's shop
                data: {
                    ...(data.name !== undefined && { name: data.name }),
                    ...(data.address !== undefined && { address: data.address }),
                    ...(data.latitude !== undefined && { latitude: data.latitude }),
                    ...(data.longitude !== undefined && { longitude: data.longitude }),
                    ...(data.placeId !== undefined && { placeId: data.placeId }),
                    ...(data.phoneNumber !== undefined && { phoneNumber: data.phoneNumber }),
                    ...(data.whatsappNumber !== undefined && { whatsappNumber: data.whatsappNumber }),
                    ...(data.shopType !== undefined && { shopType: data.shopType }),
                    ...(data.whatsappEnabled !== undefined && { whatsappEnabled: data.whatsappEnabled }),
                    // whatsappPhoneNumber NO se acepta aquí: lo fija el servidor al conectar
                    // WhatsApp y el enrutado de mensajes depende de él (seguridad, A1).
                    ...(data.logoUrl !== undefined && { logoUrl: data.logoUrl }),
                    ...(ownerNotificationPhone !== undefined && { ownerNotificationPhone }),
                    ...(typeof data.ownerAssistantEnabled === 'boolean' && { ownerAssistantEnabled: data.ownerAssistantEnabled }),
                    ...(touchesLocale && locale.ok && locale.data),
                }
            });

            return NextResponse.json(toShopResponse(updatedShop));
        } catch (error) {
            console.error("Update Shop Error:", error);
            return NextResponse.json(
                { error: "Failed to update shop" },
                { status: 500 }
            );
        }
    }, request as any, ['SUPER_ADMIN', 'ORG_ADMIN'] as Role[]);
}
