import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { ensureProfessional, professionalSeatAvailable } from "@/lib/team/invitation-service";
import { PLAN_ROLE_ERROR, planAllowsRole } from "@/lib/team/invitation-shared";
import { withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";

/**
 * Cambiar el rol de alguien del equipo o quitarlo.
 *
 * Solo el dueño (ORG_ADMIN) y solo sobre membresías de SU clínica. Antes bastaba con tener
 * sesión y el `id`: el admin de otra clínica podía ascender o borrar a cualquiera
 * (E2E-C2). Una membresía de otra clínica responde 404, igual que una que no existe, para
 * no revelar qué ids son válidos.
 */
const STAFF_ROLES = ["ORG_ADMIN", "TEAM_LEADER", "PROFESSIONAL", "RECEPTIONIST"] as const;
type StaffRole = (typeof STAFF_ROLES)[number];

async function findInShop(id: string, shopId: string | null | undefined) {
    if (!shopId) return null;
    return db.membership.findFirst({ where: { id, shopId }, select: { id: true, shopId: true, userId: true, role: true } });
}

/** Sin ningún administrador, nadie podría gestionar la clínica ni recuperar el acceso. */
async function isLastAdmin(member: { shopId: string; role: string }) {
    return member.role === "ORG_ADMIN" && (await db.membership.count({ where: { shopId: member.shopId, role: "ORG_ADMIN" } })) <= 1;
}
const LAST_ADMIN_ERROR = "Es el único administrador de la clínica. Nombra antes a otro.";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const { id } = await params;
            const body = await request.json().catch(() => ({}));
            const role = body?.role as string | undefined;
            const teamId = body?.teamId as string | undefined;

            if (role !== undefined && !STAFF_ROLES.includes(role as StaffRole)) {
                return NextResponse.json({ error: "Rol no válido" }, { status: 400 });
            }

            const member = await findInShop(id, authUser.shopId);
            if (!member) return NextResponse.json({ error: "Not found" }, { status: 404 });

            const changes = role !== undefined && role !== member.role;
            if (changes && (await isLastAdmin(member))) return NextResponse.json({ error: LAST_ADMIN_ERROR }, { status: 409 });
            const shop = changes ? await db.shop.findUnique({ where: { id: member.shopId }, select: { plan: true } }) : null;
            if (changes && !planAllowsRole(shop?.plan, role)) return NextResponse.json({ error: PLAN_ROLE_ERROR }, { status: 403 });

            if (changes && role === "PROFESSIONAL") {
                if (!(await professionalSeatAvailable(db, member.shopId, shop?.plan ?? "SOLO"))) {
                    return NextResponse.json({ error: "Tu plan no admite más profesionales. Amplíalo para añadir otro." }, { status: 403 });
                }
                const person = await db.user.findUnique({ where: { id: member.userId }, select: { name: true } });
                await ensureProfessional(db, { shopId: member.shopId, userId: member.userId, knownAs: person?.name, name: person?.name });
            }

            const updated = await db.membership.update({
                where: { id: member.id },
                data: {
                    ...(role ? { role: role as StaffRole } : {}),
                    teamId: teamId || null,
                },
            });

            return NextResponse.json(updated);
        } catch (error: any) {
            console.error("Update Member Error:", error?.message);
            return NextResponse.json({ error: "Internal server error" }, { status: 500 });
        }
    }, request as any, ["ORG_ADMIN"]);
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const { id } = await params;

            const member = await findInShop(id, authUser.shopId);
            if (!member) return NextResponse.json({ error: "Not found" }, { status: 404 });

            if (await isLastAdmin(member)) return NextResponse.json({ error: LAST_ADMIN_ERROR }, { status: 409 });

            await db.membership.delete({ where: { id: member.id } });

            return NextResponse.json({ success: true });
        } catch (error: any) {
            console.error("Delete Member Error:", error?.message);
            return NextResponse.json({ error: "Internal server error" }, { status: 500 });
        }
    }, request as any, ["ORG_ADMIN"]);
}
