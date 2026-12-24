/**
 * GET /api/cron/owner-digest
 * Runs every 15 minutes. For each shop with ownerNotificationPhone set,
 * sends a morning digest ~15 min before opening and an evening digest ~15 min after closing.
 */

import { isGuidedDemo } from '@/lib/public-booking/online';
import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { db } from '@/lib/database';
import { formatMinorUnits } from '@/lib/localization/money';
import { sendOwnerMorningDigest, sendOwnerEveningDigest, sendOwnerWeeklyValue } from '@/lib/whatsapp/owner-notifier';
import { zonedDate, zonedTimeToInstant } from '@/lib/time/zoned';
import { uses24hClock } from '@/lib/localization/datetime';
import { computeValueReport } from '@/lib/reports/value';

function verifyCronSecret(request: NextRequest): boolean {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
        console.error('[owner-digest] CRON_SECRET not set');
        return false;
    }
    const authHeader = request.headers.get('authorization');
    if (!authHeader) return false;
    const expected = `Bearer ${cronSecret}`;
    if (authHeader.length !== expected.length) return false;
    return timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected));
}

function nowInTz(tz: string): { dayOfWeek: number; hhmm: string } {
    const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });
    const parts = fmt.formatToParts(new Date());
    const weekday = parts.find(p => p.type === 'weekday')?.value ?? 'Sun';
    const hour = parts.find(p => p.type === 'hour')?.value ?? '00';
    const minute = parts.find(p => p.type === 'minute')?.value ?? '00';
    const days: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return { dayOfWeek: days[weekday] ?? 0, hhmm: `${hour === '24' ? '00' : hour}:${minute}` };
}

function minutesDiff(a: string, b: string): number {
    const [ah, am] = a.split(':').map(Number);
    const [bh, bm] = b.split(':').map(Number);
    return (ah * 60 + am) - (bh * 60 + bm);
}

export async function GET(request: NextRequest) {
    if (!verifyCronSecret(request)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const shops = await db.shop.findMany({
        where: { ownerNotificationPhone: { not: null } },
        select: {
            id: true,
            timezone: true,
            country: true,
            currency: true,
            bookingSlug: true,
            ownerNotificationPhone: true,
            hours: { select: { dayOfWeek: true, startTime: true, endTime: true } },
        },
    });

    let morningCount = 0;
    let eveningCount = 0;

    await Promise.allSettled(
        shops.map(async (shop) => {
            if (!shop.ownerNotificationPhone) return;
            const tz = shop.timezone ?? 'America/Santo_Domingo';
            const now = nowInTz(tz);
            const todayHours = shop.hours.filter(h => h.dayOfWeek === now.dayOfWeek);

            for (const slot of todayHours) {
                const minsToOpen = minutesDiff(slot.startTime, now.hhmm);
                // Morning: 0–15 minutes before opening
                if (minsToOpen >= 0 && minsToOpen <= 15) {
                    // Día de la clínica: `new Date('…T00:00:00')` es medianoche del servidor (UTC),
                    // y en Santo Domingo dejaba fuera las citas de después de las 20:00.
                    const tzDate = zonedDate(new Date(), tz);
                    const startOfToday = zonedTimeToInstant(tzDate, 0, tz);
                    const endOfToday = new Date(zonedTimeToInstant(tzDate, 24 * 60, tz).getTime() - 1);

                    const appointments = await db.appointment.findMany({
                        where: {
                            shopId: shop.id,
                            startTime: { gte: startOfToday, lte: endOfToday },
                            status: { in: ['CONFIRMED', 'SCHEDULED'] },
                        },
                        orderBy: { startTime: 'asc' },
                        select: { startTime: true },
                    });

                    // Lunes: el resumen semanal de lo que IAEVA consiguió, aunque hoy no haya citas.
                    if (now.dayOfWeek === 1) {
                        const report = await computeValueReport(db as never, {
                            shopId: shop.id, timeZone: tz,
                            from: zonedTimeToInstant(tzDate, -7 * 24 * 60, tz), to: startOfToday,
                        });
                        if (report.bookings > 0 || report.slotsRefilled > 0) {
                            await sendOwnerWeeklyValue({
                                shopId: shop.id,
                                bookings: report.bookings,
                                value: formatMinorUnits(report.bookingsValueMinor, shop.currency),
                                afterHours: report.afterHoursBookings,
                                refilled: report.slotsRefilled,
                            });
                        }
                    }

                    if (appointments.length === 0) return;

                    const fmt = (d: Date) => new Intl.DateTimeFormat(`es-${shop.country ?? 'DO'}`, {
                        timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: !uses24hClock(shop.country ?? 'DO'),
                    }).format(d);

                    await sendOwnerMorningDigest({
                        shopId: shop.id,
                        totalAppointments: appointments.length,
                        firstAppointment: fmt(appointments[0].startTime),
                        lastAppointment: fmt(appointments[appointments.length - 1].startTime),
                    });
                    morningCount++;
                }

                const minsSinceClose = minutesDiff(now.hhmm, slot.endTime);
                // Evening: 0–15 minutes after closing
                // La agenda de demos de IAEVA no tiene caja que cerrar: solo aviso por reserva y
                // el resumen de la mañana cuando hay demos.
                if (minsSinceClose >= 0 && minsSinceClose <= 15 && !isGuidedDemo(shop.bookingSlug)) {
                    // Día de la clínica: `new Date('…T00:00:00')` es medianoche del servidor (UTC),
                    // y en Santo Domingo dejaba fuera las citas de después de las 20:00.
                    const tzDate = zonedDate(new Date(), tz);
                    const startOfToday = zonedTimeToInstant(tzDate, 0, tz);
                    const endOfToday = new Date(zonedTimeToInstant(tzDate, 24 * 60, tz).getTime() - 1);

                    const [completed, total, noShows, revenue] = await Promise.all([
                        db.appointment.count({
                            where: { shopId: shop.id, startTime: { gte: startOfToday, lte: endOfToday }, status: 'COMPLETED' },
                        }),
                        db.appointment.count({
                            where: { shopId: shop.id, startTime: { gte: startOfToday, lte: endOfToday }, status: { not: 'CANCELLED' } },
                        }),
                        db.appointment.count({
                            where: { shopId: shop.id, startTime: { gte: startOfToday, lte: endOfToday }, status: 'NO_SHOW' },
                        }),
                        db.appointment.aggregate({
                            where: { shopId: shop.id, startTime: { gte: startOfToday, lte: endOfToday }, status: 'COMPLETED' },
                            _sum: { paidAmountMinor: true },
                        }),
                    ]);

                    const newClients = await db.client.count({
                        where: { shopId: shop.id, createdAt: { gte: startOfToday, lte: endOfToday } },
                    });

                    const revenueAmount = revenue._sum.paidAmountMinor ?? 0;
                    // Unidades menores (DEF-002): sin convertir, el dueño leía cien veces más.
                    const revenueStr = formatMinorUnits(revenueAmount, shop.currency);

                    await sendOwnerEveningDigest({
                        shopId: shop.id,
                        completed,
                        total,
                        noShows,
                        newClients,
                        revenue: revenueStr,
                    });
                    eveningCount++;
                }
            }
        })
    );

    return NextResponse.json({ ok: true, morningCount, eveningCount });
}
