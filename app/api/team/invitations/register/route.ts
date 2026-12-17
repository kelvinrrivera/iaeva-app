/**
 * POST /api/team/invitations/register — quien recibe una invitación y no tiene cuenta
 * la crea aquí y queda unido a la clínica en el mismo paso.
 *
 * La cuenta se crea ya confirmada, sin el email de confirmación de Supabase: el enlace de
 * invitación (secreto, de un solo uso, 72 h) llegó a la persona por un canal que eligió
 * la clínica, y pedir además un email de confirmación hacía depender el alta de un correo
 * que puede no llegar. Si la invitación lleva email, solo vale ese email.
 *
 * Si algo falla después de crear la cuenta, se deshace: no quedan cuentas a medias ni
 * clínicas creadas por error.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { db } from "@/lib/database";
import { checkRateLimit, extractIP, rateLimitResponse } from "@/lib/rate-limit";
import { acceptInvitation, checkInvitation, professionalSeatAvailable } from "@/lib/team/invitation-service";
import { ACTIVE_SHOP_COOKIE, ACTIVE_SHOP_COOKIE_MAX_AGE } from "@/lib/tenancy/active-shop-server";

const schema = z.object({
    code: z.string().min(4).max(128),
    name: z.string().trim().min(2, "Escribe tu nombre").max(120),
    email: z.string().trim().toLowerCase().email("Email no válido").max(255),
    password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(72),
});

function adminClient() {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return null;
    return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function POST(request: Request) {
    const rl = await checkRateLimit(`invite-register:${extractIP(request)}`, "auth");
    if (!rl.success) return rateLimitResponse();

    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
        const first = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
        return NextResponse.json({ error: first || "Datos no válidos" }, { status: 400 });
    }
    const { code, name, email, password } = parsed.data;

    const check = await checkInvitation(db as never, code);
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.httpStatus });
    const inv = check.invitation;

    if (inv.email && inv.email.toLowerCase() !== email) {
        return NextResponse.json({ error: `Usa el email al que te llegó la invitación: ${inv.email}` }, { status: 400 });
    }
    if (inv.role === "PROFESSIONAL" && !(await professionalSeatAvailable(db as never, inv.shopId, inv.shop.plan))) {
        return NextResponse.json(
            { error: "La clínica alcanzó el límite de profesionales de su plan. Avísale para que lo amplíe." },
            { status: 403 },
        );
    }
    if (await db.user.findUnique({ where: { email }, select: { id: true } })) {
        return NextResponse.json(
            { code: "email_exists", error: "Ya tienes una cuenta con ese email. Inicia sesión para aceptar la invitación." },
            { status: 409 },
        );
    }

    const admin = adminClient();
    if (!admin) {
        console.error("[invite-register] Falta la configuración de Supabase");
        return NextResponse.json({ error: "No se pudo crear la cuenta. Inténtalo más tarde." }, { status: 500 });
    }

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { name, full_name: name },
    });
    if (createErr || !created?.user) {
        const exists = /already|exists|registered/i.test(createErr?.message ?? "");
        if (!exists) console.error("[invite-register] createUser:", createErr?.message);
        return NextResponse.json(
            exists
                ? { code: "email_exists", error: "Ya tienes una cuenta con ese email. Inicia sesión para aceptar la invitación." }
                : { error: "No se pudo crear la cuenta. Inténtalo de nuevo." },
            { status: exists ? 409 : 500 },
        );
    }
    const userId = created.user.id;

    const rollback = async () => {
        try { await db.user.deleteMany({ where: { id: userId } }); } catch { /* se registra abajo */ }
        try { await admin.auth.admin.deleteUser(userId); } catch (err: any) {
            console.error("[invite-register] No se pudo deshacer la cuenta:", err?.message);
        }
    };

    try {
        await db.user.create({ data: { id: userId, email, name } });
        const result = await acceptInvitation(db as never, { code, userId, userEmail: email, userName: name });
        if (!result.ok) {
            await rollback();
            return NextResponse.json({ error: result.error }, { status: result.httpStatus });
        }
        const res = NextResponse.json({ success: true, shopId: result.shopId, shopName: result.shopName }, { status: 201 });
        res.cookies.set(ACTIVE_SHOP_COOKIE, result.shopId, {
            path: "/",
            sameSite: "lax",
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            maxAge: ACTIVE_SHOP_COOKIE_MAX_AGE,
        });
        return res;
    } catch (err: any) {
        console.error("[invite-register] Error:", err?.message);
        await rollback();
        return NextResponse.json({ error: "No se pudo crear la cuenta. Inténtalo de nuevo." }, { status: 500 });
    }
}
