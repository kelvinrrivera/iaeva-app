import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { db } from "./database";
import { verifiedSessionUser } from "./auth/session-user";
import { VIEW_AS_COOKIE, effectiveRole } from "./auth/view-as";
import { ACTIVE_SHOP_COOKIE, orderByActiveShop } from "./tenancy/active-shop-server";

/**
 * Usuario de la sesión, verificado con `getClaims` (E2E-M12: sin llamada de red a
 * Supabase Auth en cada render cuando el JWT se puede verificar en local).
 */
export async function getCurrentUser() {
    const cookieStore = await cookies();
    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll() {
                    return cookieStore.getAll().map(({ name, value }) => ({ name, value }));
                },
                setAll(cookiesToSet) {
                    // En un Server Component no se pueden escribir cookies; el refresco
                    // de sesión lo hace el proxy. Ignorar evita romper el render.
                    try {
                        cookiesToSet.forEach(({ name, value, options }) =>
                            cookieStore.set(name, value, options)
                        );
                    } catch {}
                },
            },
        }
    );
    return verifiedSessionUser(supabase as never);
}

/**
 * Membresías que autorizan a usar el panel: ACTIVE y de personal, en orden estable.
 *
 * Los llamadores usan `memberships[0]`. Con todas las filas, una membresía revocada (o la
 * de un paciente) podía quedar primera: un administrador despedido veía el panel y creaba
 * invitaciones para volver a entrar (E2E-C3). Mismo criterio que `resolveTenant`.
 */
const AUTHORIZING_MEMBERSHIPS = {
    where: { status: 'ACTIVE' as const, role: { not: 'CUSTOMER' as const } },
    orderBy: { shopId: 'asc' as const },
    include: { shop: true, team: true },
};

export async function getProfileWithMembership() {
    const user = await getCurrentUser();
    if (!user) return null;

    // E2E-M7: sin correos en los logs; el id basta para correlacionar.
    let profile = await db.user.findUnique({
        where: { id: user.id },
        include: { memberships: AUTHORIZING_MEMBERSHIPS },
    });

    if (!profile && user.email) {
        profile = await db.user.findUnique({
            where: { email: user.email },
            include: { memberships: AUTHORIZING_MEMBERSHIPS },
        });
        if (profile) console.warn("[Auth-Utils] Usuario encontrado por email con otro id", { userId: user.id });
        else console.error("[Auth-Utils] Sesión sin usuario en la base de datos", { userId: user.id });
    }
    if (!profile) return null;

    // E2E-H5: la clínica elegida en el selector va primera; los llamadores usan `[0]`.
    const cookieStore = await cookies();
    const active = cookieStore.get(ACTIVE_SHOP_COOKIE)?.value;
    const view = cookieStore.get(VIEW_AS_COOKIE)?.value;
    return {
        ...profile,
        // `role` es con el que se trabaja; `realRole`, el de la membresía («Ver como»).
        memberships: orderByActiveShop(profile.memberships, active).map((m) => ({
            ...m, realRole: m.role, role: effectiveRole(m.role, { userId: user.id, shopId: m.shopId }, view),
        })),
    };
}

export async function getActiveRole(shopId?: string) {
    const profile = await getProfileWithMembership();
    if (!profile) return null;

    // If super admin, they have it globally
    const isSuper = profile.memberships.find(m => m.role === "SUPER_ADMIN");
    if (isSuper) return "SUPER_ADMIN";

    // Otherwise, check for specific shop or first membership
    const membership = shopId
        ? profile.memberships.find(m => m.shopId === shopId)
        : profile.memberships[0];

    return membership?.role || null;
}
