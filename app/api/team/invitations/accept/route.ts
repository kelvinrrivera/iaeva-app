/**
 * POST /api/team/invitations/accept — la persona con sesión acepta una invitación.
 *
 * Es el camino de quien ya tiene cuenta (en otra clínica o de antes). Quien no tiene
 * cuenta usa …/register, que crea la cuenta y acepta en un solo paso.
 *
 * Deja la clínica invitada como activa para que, si la persona trabaja en varias, entre
 * directamente en esta.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/database";
import { withAuth, type AuthenticatedUser } from "@/lib/auth-middleware";
import { checkRateLimit, extractIP, rateLimitResponse } from "@/lib/rate-limit";
import { acceptInvitation } from "@/lib/team/invitation-service";
import { ACTIVE_SHOP_COOKIE, ACTIVE_SHOP_COOKIE_MAX_AGE } from "@/lib/tenancy/active-shop-server";

const acceptSchema = z.object({ code: z.string().min(4).max(128) });

export async function POST(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        const rl = await checkRateLimit(`invite-accept:${authUser.id}:${extractIP(request)}`, "auth");
        if (!rl.success) return rateLimitResponse();

        const parsed = acceptSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return NextResponse.json({ error: "Código inválido" }, { status: 400 });

        // La membresía necesita la fila del usuario; quien nunca pasó por /api/auth/profile
        // aún no la tiene.
        const existing = await db.user.findUnique({ where: { id: authUser.id }, select: { id: true, name: true } });
        if (!existing) {
            try {
                await db.user.create({ data: { id: authUser.id, email: authUser.email || null, name: authUser.name || null } });
            } catch {
                return NextResponse.json(
                    { error: "Ya hay otra cuenta con ese email. Escríbenos y lo resolvemos." },
                    { status: 409 },
                );
            }
        }

        const result = await acceptInvitation(db as never, {
            code: parsed.data.code,
            userId: authUser.id,
            userEmail: authUser.email,
            userName: existing?.name ?? authUser.name,
        });
        if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.httpStatus });

        const res = NextResponse.json({ success: true, shopId: result.shopId, shopName: result.shopName });
        res.cookies.set(ACTIVE_SHOP_COOKIE, result.shopId, {
            path: "/",
            sameSite: "lax",
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            maxAge: ACTIVE_SHOP_COOKIE_MAX_AGE,
        });
        return res;
    }, request as any);
}
