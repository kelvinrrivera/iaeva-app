import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { startOfDay, endOfDay, subDays } from "date-fns";
import { buildActivitySeries } from "@/lib/dashboard/activity-series";
import { withAuth, type AuthenticatedUser } from "@/lib/auth-middleware";

export async function GET(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const shopId = authUser.shopId;

            if (!shopId) {
                return NextResponse.json(
                    { error: "No shop found for user" },
                    { status: 404 }
                );
            }

            const now = new Date();
            const start = startOfDay(now);
            const end = endOfDay(now);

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
            const seriesStart = startOfDay(subDays(now, 6));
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
            const activity = buildActivitySeries(seriesStart, 7, aptRows.map((r) => r.startTime), msgRows.map((r) => r.createdAt));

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
    }, request as any);
}

