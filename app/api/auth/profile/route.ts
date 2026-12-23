import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { withAuth, type AuthenticatedUser } from "@/lib/auth-middleware";
import { attributeShop, parseRef, REF_COOKIE } from "@/lib/prospecting/attribution";
import { getProfileWithMembership } from "@/lib/auth-utils";
import { homePathAfterLogin } from "@/lib/auth/home-path";
import { isOwnerEmail } from "@/lib/admin-auth";
import { toShopResponse } from "@/lib/security/shop-secrets";

/**
 * GET — quién soy y en qué clínicas trabajo (solo membresías activas de personal).
 * La bandeja lo usa para suscribirse al tiempo real de su clínica; sin este método
 * respondía 405 y Conversaciones no se actualizaba sola (E2E-M1).
 */
export async function GET() {
    const profile = await getProfileWithMembership();
    if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json(
        { id: profile.id, memberships: profile.memberships.map((m) => ({ shopId: m.shopId, role: m.role })) },
        { headers: { "Cache-Control": "private, no-store" } },
    );
}

export async function POST(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const body = await request.json().catch(() => ({}));
            const { intent } = body;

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
                            cookiesToSet.forEach(({ name, value, options }) =>
                                cookieStore.set(name, value, options)
                            );
                        },
                    },
                }
            );
            const { data: { user }, error: authError } = await supabase.auth.getUser();

            if (authError || !user) {
                return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
            }

            const phone = user.phone || null;
            const email = user.email || null;

            // First try to find user by Supabase ID
            let dbUser = await db.user.findUnique({
                where: { id: user.id },
                include: {
                    memberships: {
                        include: { shop: true, team: true }
                    }
                }
            });

            // If not found by ID, try by email or phone (for seeded users or existing records)
            if (!dbUser && email) {
                const userByEmail = await db.user.findUnique({
                    where: { email },
                    include: {
                        memberships: {
                            include: { shop: true, team: true }
                        }
                    }
                });
                if (userByEmail) {
                    dbUser = userByEmail;
                }
            }

            if (!dbUser && phone) {
                const userByPhone = await db.user.findUnique({
                    where: { phoneNumber: phone },
                    include: {
                        memberships: {
                            include: { shop: true, team: true }
                        }
                    }
                });
                if (userByPhone) {
                    dbUser = userByPhone;
                }
            }

            // If still not found, create new user
            if (!dbUser) {
                dbUser = await db.user.create({
                    data: {
                        id: user.id,
                        phoneNumber: phone,
                        email,
                        name: user.user_metadata?.full_name || user.user_metadata?.name || null,
                        avatarUrl: user.user_metadata?.avatar_url,
                    },
                    include: {
                        memberships: {
                            include: { shop: true, team: true }
                        }
                    }
                });
            } else {
                // Update existing user data.
                // Only migrate IDs that were generated as placeholders by admins
                // (prefix pending_ or temp_). Never overwrite a real Supabase UID.
                const isPlaceholderId = dbUser.id.startsWith('pending_') || dbUser.id.startsWith('temp_');
                const needsIdSync = dbUser.id !== user.id && isPlaceholderId;
                if (dbUser.id !== user.id && !isPlaceholderId) {
                    console.warn("[Profile API] ID mismatch but source is not a placeholder — skipping migration", { dbId: dbUser.id });
                }
                if (needsIdSync) {
                    console.log("[Profile API] Syncing placeholder DB ID to Supabase UID:", { old: dbUser.id, new: user.id });
                    // Update memberships to new ID first, then update user ID
                    await db.membership.updateMany({
                        where: { userId: dbUser.id },
                        data: { userId: user.id },
                    });
                    // Delete old user record and create with new ID
                    await db.user.delete({ where: { id: dbUser.id } });
                    dbUser = await db.user.create({
                        data: {
                            id: user.id,
                            phoneNumber: dbUser.phoneNumber,
                            email: user.email || dbUser.email || null,
                            name: user.user_metadata?.full_name || user.user_metadata?.name || dbUser.name,
                            avatarUrl: user.user_metadata?.avatar_url || dbUser.avatarUrl,
                        },
                        include: {
                            memberships: {
                                include: { shop: true, team: true }
                            }
                        }
                    });
                } else {
                    dbUser = await db.user.update({
                        where: { id: dbUser.id },
                        data: {
                            name: user.user_metadata?.full_name || user.user_metadata?.name || dbUser.name,
                            avatarUrl: user.user_metadata?.avatar_url || dbUser.avatarUrl,
                        },
                        include: {
                            memberships: {
                                include: { shop: true, team: true }
                            }
                        }
                    });
                }
            }

            if (dbUser.memberships.length === 0 && intent === "CREATE") {
                const shopName = `${dbUser.name}'s Shop`;
                // La prueba no empieza aquí: empieza cuando la clínica da la tarjeta en
                // Stripe Checkout (último paso del alta), que fija `trialEnd` por webhook.
                // Hasta entonces queda en `pending_payment` y el asistente no responde.
                const shop = await db.shop.create({
                    data: {
                        name: shopName,
                        plan: "TEAM",
                        subscriptionStatus: "pending_payment",
                    }
                });

                await db.membership.create({
                    data: {
                        userId: dbUser.id,
                        shopId: shop.id,
                        role: "ORG_ADMIN"
                    }
                });

                // Si llegó por un email del motor de prospección, queda atribuida (D-18).
                await attributeShop(db as never, shop.id, parseRef(cookieStore.get(REF_COOKIE)?.value))
                    .catch((err) => console.error("[Profile API] atribución fallida", err));

                await db.professional.create({
                    data: {
                        name: dbUser.name || "Owner",
                        email: dbUser.email || null,
                        shopId: shop.id,
                        userId: dbUser.id
                    }
                });

                // Founder program: first N signups get a 50% lifetime discount
                // applied to whichever paid plan they choose after trial. Atomic
                // — won't grant beyond the cap even if two signups race.
                const { assignFounderIfAvailable } = await import('@/lib/founder-program');
                await assignFounderIfAvailable(shop.id).catch(err => {
                    console.error('[auth/profile] founder assignment failed:', err);
                });
            }

            return NextResponse.json({
                ...dbUser,
                // Sin secretos de la clínica: tokens ni enlace del calendario (seguridad, M2).
                memberships: dbUser.memberships.map((m) => ({ ...m, shop: m.shop ? toShopResponse(m.shop) : m.shop })),
                needsOnboarding: dbUser.memberships.length === 0,
                // E2E-M10: el owner del SaaS va a /admin, no al alta de clínica.
                home: homePathAfterLogin({ isOwner: isOwnerEmail(email), membershipCount: dbUser.memberships.length, roles: dbUser.memberships.map((m) => m.role) }),
            });
        } catch (error: any) {
            console.error("Profile Sync Error:", error);
            return NextResponse.json({ error: "Internal server error", details: error.message }, { status: 500 });
        }
    }, request as any);
}
