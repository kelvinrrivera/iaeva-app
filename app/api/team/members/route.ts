import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getProfileWithMembership } from "@/lib/auth-utils";
import { z } from "zod";
import { normalizeLoginPhone, phoneExample } from "@/lib/phone";

import { withAuth, withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";

/**
 * GET — lista del equipo de la clínica activa. También para el responsable de equipo,
 * que tiene la pantalla en el menú (E2E-M9). Usa la clínica resuelta por `requireAuth`,
 * no `memberships[0]`.
 */
export async function GET(request: Request) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            if (!authUser.shopId) {
                return NextResponse.json({ error: "Sin clínica activa" }, { status: 403 });
            }

            const members = await db.membership.findMany({
                where: { shopId: authUser.shopId },
                include: {
                    user: true,
                    team: true
                },
                orderBy: {
                    role: 'asc'
                }
            });

            return NextResponse.json(members);
        } catch (error: any) {
            console.error("Fetch Team Error:", error);
            return NextResponse.json({ error: "Internal server error" }, { status: 500 });
        }
    }, request as any, ["SUPER_ADMIN", "ORG_ADMIN", "TEAM_LEADER"]);
}

const addMemberSchema = z.object({
    name: z.string().min(2, "El nombre debe tener al menos 2 caracteres"),
    phone: z.string().min(8, "Numero de telefono invalido"),
    role: z.enum(["PROFESSIONAL", "TEAM_LEADER"]).default("PROFESSIONAL"),
});

/**
 * POST /api/team/members — Admin adds a team member directly by phone number.
 * Creates a User record (with temp ID) + Membership. When the member logs in
 * with Supabase OTP using this phone, /api/auth/profile syncs the ID.
 */
export async function POST(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const profile = await getProfileWithMembership();
            const membership = profile?.memberships[0];

            if (!membership || !["SUPER_ADMIN", "ORG_ADMIN"].includes(membership.role)) {
                return NextResponse.json({ error: "No autorizado" }, { status: 401 });
            }

            const body = await request.json();
            const parsed = addMemberSchema.safeParse(body);
            if (!parsed.success) {
                return NextResponse.json(
                    { error: "Datos invalidos", details: parsed.error.flatten().fieldErrors },
                    { status: 400 }
                );
            }

            const { name, phone, role } = parsed.data;

            // E.164 sin «+», con el prefijo del país de la clínica si no se escribió.
            // Antes solo se quitaban los símbolos: «809 555 0100» se guardaba sin el 1.
            const shop = await db.shop.findUnique({ where: { id: membership.shopId }, select: { country: true } });
            const normalizedPhone = normalizeLoginPhone(phone, shop?.country);
            if (!normalizedPhone) {
                return NextResponse.json(
                    { error: `Número de teléfono no válido. Ejemplo: ${phoneExample(shop?.country)}` },
                    { status: 400 }
                );
            }

            // Enforce plan limits
            const { canAddProfessional } = await import("@/lib/plan-enforcement");
            const limitCheck = await canAddProfessional(membership.shopId);
            if (!limitCheck.allowed) {
                return NextResponse.json({ error: limitCheck.reason }, { status: 403 });
            }

            // Check if user with this phone already exists
            let user = await db.user.findFirst({
                where: {
                    OR: [
                        { phoneNumber: normalizedPhone },
                        { phoneNumber: `+${normalizedPhone}` },
                        { phoneNumber: phone },
                    ]
                }
            });

            if (user) {
                // Check if they already belong to this shop
                const existingMembership = await db.membership.findFirst({
                    where: { userId: user.id, shopId: membership.shopId }
                });
                if (existingMembership) {
                    return NextResponse.json(
                        { error: "Este numero ya pertenece a tu equipo" },
                        { status: 409 }
                    );
                }
            } else {
                // Create user with temp ID — will be synced to Supabase UID on first login
                user = await db.user.create({
                    data: {
                        id: `pending_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
                        phoneNumber: normalizedPhone,
                        name,
                    }
                });
            }

            // Create membership
            const newMembership = await db.membership.create({
                data: {
                    userId: user.id,
                    shopId: membership.shopId,
                    role,
                },
                include: {
                    user: true,
                    team: true,
                }
            });

            // Also create a Professional record so they appear in scheduling
            const existingProfessional = await db.professional.findFirst({
                where: { shopId: membership.shopId, userId: user.id }
            });
            if (!existingProfessional) {
                await db.professional.create({
                    data: {
                        name,
                        shopId: membership.shopId,
                        userId: user.id,
                    }
                });
            }

            return NextResponse.json(newMembership, { status: 201 });
        } catch (error: any) {
            console.error("Add Member Error:", error);
            return NextResponse.json(
                { error: error.message || "Error al añadir miembro" },
                { status: 500 }
            );
        }
    }, request as any);
}
