import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";

/**
 * GET — lista del equipo de la clínica activa. También para el responsable de equipo,
 * que tiene la pantalla en el menú (E2E-M9). Usa la clínica resuelta por `requireAuth`,
 * no `memberships[0]`.
 *
 * Las altas ya no se hacen aquí: van por invitación (/api/team/invitations). El alta
 * por teléfono dejaba a la persona sin forma de entrar.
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

