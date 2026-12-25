import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { CLINIC_MANAGER_ROLES } from '@/lib/auth/route-roles';
import { ownProfessionalIds, ownsProfessional } from "@/lib/auth/scope";
import { withAuth, type AuthenticatedUser } from "@/lib/auth-middleware";

export async function GET(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const { searchParams } = new URL(request.url);
            const professionalId = searchParams.get("professionalId");

            if (!professionalId) {
                return NextResponse.json({ error: "professionalId is required" }, { status: 400 });
            }

            const shopId = authUser.shopId;

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            // 🔒 SECURITY: Verificar que el profesional pertenezca al shop
            const professional = await db.professional.findFirst({
                where: {
                    id: professionalId,
                    shopId
                }
            });

            if (!professional || !ownsProfessional(await ownProfessionalIds(db, authUser), professional.id)) {
                return NextResponse.json({ error: "Professional not found" }, { status: 404 });
            }

            const settings = await db.availability.findMany({
                where: { professionalId },
                orderBy: { dayOfWeek: "asc" }
            });

            return NextResponse.json(settings);
        } catch (error) {
            console.error("Fetch Settings Error:", error);
            return NextResponse.json({ error: "Failed to fetch availability settings" }, { status: 500 });
        }
    }, request as any);
}

export async function POST(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const data = await request.json();
            const { professionalId, schedules } = data;

            if (!professionalId) {
                return NextResponse.json({ error: "professionalId is required" }, { status: 400 });
            }

            const shopId = authUser.shopId;

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            // 🔒 SECURITY: Verificar que el profesional pertenezca al shop
            const professional = await db.professional.findFirst({
                where: {
                    id: professionalId,
                    shopId
                }
            });

            if (!professional) {
                return NextResponse.json({ error: "Professional not found in your shop" }, { status: 404 });
            }

            // 🔒 Un profesional solo cambia su propio horario; los responsables, el de cualquiera
            // (revisión de seguridad 2026-12-22, M1).
            const isManager = !!authUser.role && CLINIC_MANAGER_ROLES.includes(authUser.role);
            if (!isManager && !(authUser.role === 'PROFESSIONAL' && ownsProfessional(await ownProfessionalIds(db, authUser), professional.id))) {
                return NextResponse.json({ error: "Solo puedes cambiar tu propio horario" }, { status: 403 });
            }

            // Transactions to clear and set new availability
            await db.$transaction(async (tx) => {
                await tx.availability.deleteMany({
                    where: { professionalId }
                });

                const activeSchedules = schedules.filter((s: any) => s.active);
                if (activeSchedules.length > 0) {
                    await tx.availability.createMany({
                        data: activeSchedules.map((s: any) => ({
                            professionalId,
                            dayOfWeek: s.dayOfWeek,
                            startTime: s.startTime,
                            endTime: s.endTime
                        }))
                    });
                }
            });

            return NextResponse.json({ success: true });
        } catch (error: any) {
            console.error("Save Settings Error:", error);
            return NextResponse.json({ error: "Failed to save availability settings" }, { status: 500 });
        }
    }, request as any);
}
