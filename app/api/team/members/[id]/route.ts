import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";

/**
 * Cambiar el rol de alguien del equipo o quitarlo.
 *
 * Solo el dueño (ORG_ADMIN) y solo sobre membresías de SU clínica. Antes bastaba con tener
 * sesión y el `id`: el admin de otra clínica podía ascender o borrar a cualquiera
 * (E2E-C2). Una membresía de otra clínica responde 404, igual que una que no existe, para
 * no revelar qué ids son válidos.
 */
const STAFF_ROLES = ["ORG_ADMIN", "TEAM_LEADER", "PROFESSIONAL"] as const;
type StaffRole = (typeof STAFF_ROLES)[number];

async function findInShop(id: string, shopId: string | null | undefined) {
    if (!shopId) return null;
    return db.membership.findFirst({ where: { id, shopId }, select: { id: true, shopId: true, userId: true } });
}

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

            await db.membership.delete({ where: { id: member.id } });

            return NextResponse.json({ success: true });
        } catch (error: any) {
            console.error("Delete Member Error:", error?.message);
            return NextResponse.json({ error: "Internal server error" }, { status: 500 });
        }
    }, request as any, ["ORG_ADMIN"]);
}
