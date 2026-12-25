/**
 * GET  /api/team/invitations — invitaciones sin aceptar de la clínica activa, con su
 *                              enlace y los canales por los que se pueden enviar.
 * POST /api/team/invitations — crea una invitación (nombre, rol y teléfono o email).
 *
 * Solo el administrador de la clínica. El envío va aparte (…/[id]/send): primero se crea
 * la invitación y luego la clínica elige el canal entre los disponibles.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/database";
import { withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";
import { normalizePhone } from "@/lib/phone";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import {
    generateInvitationCode,
    loadShopChannelFlags,
    professionalSeatAvailable,
} from "@/lib/team/invitation-service";
import { INVITABLE_ROLES, INVITATION_TTL_HOURS, PLAN_ROLE_ERROR, planAllowsRole } from "@/lib/team/invitation-shared";
import { serializeInvitation } from "@/lib/team/invitation-serialize";
import { appBaseUrl } from "@/lib/team/app-url";

const MANAGERS = ["SUPER_ADMIN", "ORG_ADMIN"] as const;

const createSchema = z.object({
    name: z.string().trim().min(2, "Escribe el nombre").max(120),
    role: z.enum(INVITABLE_ROLES).default("PROFESSIONAL"),
    phone: z.string().trim().max(32).optional().nullable(),
    email: z.string().trim().toLowerCase().email("Email no válido").max(255).optional().nullable().or(z.literal("")),
});

export async function GET(request: Request) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        const shopId = authUser.shopId!;
        const [rows, flags, shop] = await Promise.all([
            db.invitation.findMany({
                where: { shopId, isUsed: false, revokedAt: null },
                orderBy: { createdAt: "desc" },
                take: 100,
            }),
            loadShopChannelFlags(db, shopId),
            db.shop.findUnique({ where: { id: shopId }, select: { name: true } }),
        ]);
        const base = appBaseUrl(request);
        return NextResponse.json({
            shopName: shop?.name ?? "",
            invitations: rows.map((r) => serializeInvitation(r, base, flags)),
        });
    }, request as any, [...MANAGERS]);
}

export async function POST(request: Request) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        const shopId = authUser.shopId!;
        const rl = await checkRateLimit(`team-invite:${shopId}`, "api");
        if (!rl.success) return rateLimitResponse();

        const body = await request.json().catch(() => null);
        const parsed = createSchema.safeParse(body ?? {});
        if (!parsed.success) {
            const first = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
            return NextResponse.json({ error: first || "Datos no válidos" }, { status: 400 });
        }
        const { name, role } = parsed.data;
        const email = parsed.data.email || null;

        const shop = await db.shop.findUnique({ where: { id: shopId }, select: { name: true, plan: true, country: true } });
        if (!shop) return NextResponse.json({ error: "Clínica no encontrada" }, { status: 404 });

        let phone: string | null = null;
        if (parsed.data.phone) {
            phone = normalizePhone(parsed.data.phone, shop.country);
            if (!phone) return NextResponse.json({ error: "Teléfono no válido" }, { status: 400 });
        }

        if (!planAllowsRole(shop.plan, role)) return NextResponse.json({ error: PLAN_ROLE_ERROR }, { status: 403 });
        if (role === "PROFESSIONAL" && !(await professionalSeatAvailable(db, shopId, shop.plan))) {
            return NextResponse.json(
                { error: "Tu plan no admite más profesionales. Amplíalo en Planes para invitar a más." },
                { status: 403 },
            );
        }

        if (email) {
            const member = await db.membership.findFirst({ where: { shopId, user: { email } }, select: { id: true } });
            if (member) return NextResponse.json({ error: "Esa persona ya forma parte del equipo." }, { status: 409 });
        }

        const contact = [phone ? { phone } : null, email ? { email } : null].filter(Boolean) as object[];
        if (contact.length) {
            const dup = await db.invitation.findFirst({
                where: { shopId, isUsed: false, revokedAt: null, expiresAt: { gt: new Date() }, OR: contact },
                select: { id: true },
            });
            if (dup) {
                return NextResponse.json(
                    { error: "Ya hay una invitación pendiente para esa persona. Reenvíala desde la lista." },
                    { status: 409 },
                );
            }
        }

        const invitation = await db.invitation.create({
            data: {
                code: generateInvitationCode(),
                shopId,
                role,
                name,
                phone,
                email,
                invitedById: authUser.id,
                expiresAt: new Date(Date.now() + INVITATION_TTL_HOURS * 3600 * 1000),
            },
        });

        const flags = await loadShopChannelFlags(db, shopId);
        return NextResponse.json(
            { shopName: shop.name, invitation: serializeInvitation(invitation, appBaseUrl(request), flags) },
            { status: 201 },
        );
    }, request as any, [...MANAGERS]);
}
