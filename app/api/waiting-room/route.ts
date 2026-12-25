/**
 * GET /api/waiting-room — turnos de hoy (en la zona horaria de la clínica).
 *
 * Devuelve las citas del día con lo necesario para recepción y para la pantalla de
 * la sala. Las canceladas no se devuelven: no van a venir.
 */
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/database";
import { withAuth, type AuthenticatedUser } from "@/lib/auth-middleware";
import { appointmentScope, ownProfessionalIds, professionalScope } from "@/lib/auth/scope";
import { dayBoundsInTimeZone } from "@/lib/waiting-room";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAuth(async (user: AuthenticatedUser) => {
    const shopId = user.shopId;
    if (!shopId) return NextResponse.json({ error: "User has no shop assigned" }, { status: 403 });

    const shop = await db.shop.findUnique({
      where: { id: shopId },
      select: { name: true, timezone: true, logoUrl: true },
    });
    if (!shop) return NextResponse.json({ error: "Shop not found" }, { status: 404 });

    const timezone = shop.timezone || "America/Santo_Domingo";
    const now = new Date();
    const { start, end } = dayBoundsInTimeZone(now, timezone);

    const ownIds = await ownProfessionalIds(db, user);
    const [appointments, professionals] = await Promise.all([
      db.appointment.findMany({
        where: { shopId, ...appointmentScope(ownIds), startTime: { gte: start, lt: end }, status: { not: "CANCELLED" } },
        select: {
          id: true, clientName: true, clientWhatsApp: true, startTime: true, endTime: true,
          status: true, arrivedAt: true, calledAt: true, paidAt: true, notes: true,
          professionalId: true,
          service: { select: { name: true, duration: true } },
          professional: { select: { name: true } },
        },
        orderBy: { startTime: "asc" },
        take: 500,
      }),
      db.professional.findMany({
        where: { shopId, ...professionalScope(ownIds) },
        select: { id: true, name: true },
        orderBy: { createdAt: "asc" },
      }),
    ]);

    return NextResponse.json({
      shop: { name: shop.name, logoUrl: shop.logoUrl, timezone },
      serverNow: now.toISOString(),
      professionals,
      appointments,
    });
  }, request);
}
