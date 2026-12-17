import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { zonedDate, zonedTimeToInstant } from "@/lib/time/zoned";
import { buildActivitySeries } from "@/lib/dashboard/activity-series";
import { withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";

export async function GET(request: Request) {
    // D1: el Resumen (con ingresos) es de dueño y responsable, igual que en el menú.
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const shopId = authUser.shopId;

            if (!shopId) {
                return NextResponse.json(
                    { error: "No shop found for user" },
                    { status: 404 }
                );
            }

            // «Hoy» es el día de la clínica, no el del servidor (UTC en producción): en Santo
            // Domingo, las citas de después de las 20:00 caían en «mañana».
            const shopTz = (await db.shop.findUnique({ where: { id: shopId }, select: { timezone: true } }))?.timezone ?? "America/Santo_Domingo";
            const now = new Date();
            const today = zonedDate(now, shopTz);
            const start = zonedTimeToInstant(today, 0, shopTz);
            const end = new Date(zonedTimeToInstant(today, 24 * 60, shopTz).getTime() - 1);

            // 1. Appointments Today (solo del shop del usuario)
            const appointmentsToday = await db.appointment.count({
                where: {
                    shopId,
                    startTime: {
                        gte: start,
                        lte: end
                    }
                }
            });

            // 2. Revenue Today — real collected (paidAt today) + pending (scheduled, not paid)
            const [paidToday, scheduledToday] = await Promise.all([
                db.appointment.findMany({
                    where: { shopId, paidAt: { gte: start, lte: end } },
                    select: { paidAmountMinor: true, service: { select: { priceMinor: true } } }
                }),
                db.appointment.findMany({
                    where: { shopId, startTime: { gte: start, lte: end }, status: { notIn: ['CANCELLED', 'NO_SHOW'] } },
                    select: { paidAt: true, service: { select: { priceMinor: true } } }
                })
            ]);

            const revenueToday = paidToday.reduce((sum, apt) => sum + (apt.paidAmountMinor ?? apt.service?.priceMinor ?? 0), 0);
            const revenuePending = scheduledToday
                .filter(apt => !apt.paidAt)
                .reduce((sum, apt) => sum + (apt.service?.priceMinor ?? 0), 0);

            // 3. Chatbot Queries (Total count in ChatHistory for today, del shop)
            const chatbotQueries = await db.chatHistory.count({
                where: {
                    shopId,
                    createdAt: {
                        gte: start,
                        lte: end
                    }
                }
            });

            // 4. New Clients Today (del shop)
            const newClientsToday = await db.client.count({
                where: {
                    shopId,
                    createdAt: {
                        gte: start,
                        lte: end
                    }
                }
            });

            // 5. Onboarding: services count, hours configured, chatbot ever used
            const servicesCount = await db.service.count({ where: { shopId, isActive: true } });
            const hoursConfigured = (await db.shopAvailability.count({ where: { shopId } })) > 0;
            const chatbotEverUsed = (await db.chatHistory.count({ where: { shopId }, take: 1 })) > 0;

            // 6. Actividad de los últimos 7 días (hoy incluido): citas por fecha de la
            //    cita y mensajes de pacientes recibidos por WhatsApp.
            const seriesStart = zonedTimeToInstant(today, -6 * 24 * 60, shopTz);
            const [aptRows, msgRows] = await Promise.all([
                db.appointment.findMany({
                    where: { shopId, startTime: { gte: seriesStart, lte: end }, status: { notIn: ["CANCELLED"] } },
                    select: { startTime: true },
                }),
                db.chatHistory.findMany({
                    where: { shopId, role: "user", createdAt: { gte: seriesStart, lte: end } },
                    select: { createdAt: true },
                }),
            ]);
            const activity = buildActivitySeries(seriesStart, 7, aptRows.map((r) => r.startTime), msgRows.map((r) => r.createdAt), shopTz);

            return NextResponse.json({
                activity,
                appointmentsToday,
                revenueToday,
                revenuePending,
                chatbotQueries,
                chatbotEverUsed,
                newClientsToday,
                servicesCount,
                hoursConfigured,
            });
        } catch (error) {
            console.error("Dashboard Stats Error:", error);
            return NextResponse.json({ error: "Failed to fetch dashboard stats" }, { status: 500 });
        }
    }, request as any, ['ORG_ADMIN', 'SUPER_ADMIN', 'TEAM_LEADER']);
}

