/**
 * DELETE /api/team/invitations/[id] — anula una invitación de la propia clínica.
 * El enlace deja de servir en el momento.
 */
import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        const { id } = await params;
        const r = await db.invitation.updateMany({
            where: { id, shopId: authUser.shopId!, isUsed: false, revokedAt: null },
            data: { revokedAt: new Date() },
        });
        if (r.count === 0) return NextResponse.json({ error: "Invitación no encontrada" }, { status: 404 });
        return NextResponse.json({ success: true });
    }, request as any, ["SUPER_ADMIN", "ORG_ADMIN"]);
}
