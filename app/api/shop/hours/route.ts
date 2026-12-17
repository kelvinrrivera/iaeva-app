import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { z } from "zod";
import { withAuth, withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";

export async function GET(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const shopId = authUser.shopId;

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            const shop = await db.shop.findFirst({
                where: { id: shopId },
                include: { hours: { orderBy: { dayOfWeek: "asc" } } }
            });

            if (!shop) {
                return NextResponse.json({ error: "Shop not found" }, { status: 404 });
            }

            return NextResponse.json(shop.hours);
        } catch (error) {
            console.error("Fetch Shop Hours Error:", error);
            return NextResponse.json({ error: "Failed to fetch shop hours" }, { status: 500 });
        }
    }, request as any);
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const schedulesSchema = z.object({
    schedules: z.array(z.object({
        dayOfWeek: z.number().int().min(0).max(6),
        startTime: z.string().regex(HHMM),
        endTime: z.string().regex(HHMM),
        active: z.boolean().optional(),
    }).refine((s) => !s.active || s.startTime < s.endTime, { message: 'La hora de cierre debe ser posterior a la de apertura.' })).max(14),
});

/**
 * POST — horario de la clínica. Solo el dueño (la pantalla de Ajustes es suya) y con
 * entrada validada: antes `{}` daba 500 y cualquier miembro del personal podía
 * reescribirlo (E2E-M8).
 */
export async function POST(request: Request) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const raw = await request.json().catch(() => null);
            const parsed = schedulesSchema.safeParse(raw);
            if (!parsed.success) {
                return NextResponse.json({ error: "Horario no válido", details: parsed.error.flatten() }, { status: 400 });
            }
            const { schedules } = parsed.data;

            if (!authUser.shopId) {
                return NextResponse.json({ error: "Shop not found" }, { status: 404 });
            }

            const shopId = authUser.shopId;

            await db.$transaction(async (tx) => {
                // Remove existing
                await tx.shopAvailability.deleteMany({
                    where: { shopId }
                });

                // Add new active schedules
                const activeSchedules = schedules.filter((s) => s.active);
                if (activeSchedules.length > 0) {
                    await tx.shopAvailability.createMany({
                        data: activeSchedules.map((s) => ({
                            shopId,
                            dayOfWeek: s.dayOfWeek,
                            startTime: s.startTime,
                            endTime: s.endTime
                        }))
                    });
                }
            });

            return NextResponse.json({ success: true });
        } catch (error: any) {
            console.error("Save Shop Hours Error:", error);
            return NextResponse.json({
                error: "Failed to save shop hours",
            }, { status: 500 });
        }
    }, request as any, ["ORG_ADMIN", "SUPER_ADMIN"]);
}
