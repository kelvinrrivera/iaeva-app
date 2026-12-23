import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import {
    addMinutes,
    format,
    parse,
    startOfDay,
    endOfDay,
    isBefore,
    isAfter,
    areIntervalsOverlapping,
    setHours,
    setMinutes
} from "date-fns";

import { withAuth, type AuthenticatedUser } from "@/lib/auth-middleware";
import { assertSlotsScope } from "@/lib/booking/slots-scope";

export async function GET(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
        const { searchParams } = new URL(request.url);
        const dateStr = searchParams.get("date"); // YYYY-MM-DD
        const serviceId = searchParams.get("serviceId");
        // DEF-005: sin valor por defecto. Antes había un id codificado ("Default for
        // demo") que consultaba la agenda de un profesional concreto de la base cuando se
        // omitía el parámetro.
        const professionalId = searchParams.get("professionalId");

        if (!dateStr || !serviceId || !professionalId) {
            return NextResponse.json({ error: "Missing required params" }, { status: 400 });
        }

        const date = new Date(dateStr);
        const dayOfWeek = date.getDay(); // 0-6 (Sun-Sat)

        // 🔒 SECURITY (DEF-005): el profesional y el servicio deben pertenecer al shop de
        // la sesión. Antes se aceptaba cualquier `professionalId` del cliente y el
        // servicio se buscaba sin filtrar por tenant.
        const [professional, service] = await Promise.all([
            db.professional.findUnique({
                where: { id: professionalId },
                select: { id: true, shopId: true },
            }),
            db.service.findUnique({ where: { id: serviceId } }),
        ]);

        const scope = assertSlotsScope({
            shopId: authUser.shopId ?? null,
            professional,
            service: service ? { id: service.id, shopId: service.shopId } : null,
        });

        if (!scope.ok) {
            return scope.code === 'NO_TENANT'
                ? NextResponse.json({ error: "No active clinic selected" }, { status: 403 })
                : NextResponse.json({ error: "Not found" }, { status: 404 });
        }

        // `assertSlotsScope` ya garantiza que ambos existen y son de este shop, pero el
        // comprobador de tipos no puede deducirlo desde otra función. Se reafirma aquí en
        // lugar de usar `!`, para que un cambio futuro en la validación no deje una
        // desreferencia nula silenciosa.
        if (!service || !professional) {
            return NextResponse.json({ error: "Not found" }, { status: 404 });
        }
        const activeShopId = authUser.shopId as string;

        // 2. Get Professional availability for this day of week
        const availability = await db.availability.findFirst({
            where: { professionalId, dayOfWeek }
        });
        if (!availability) return NextResponse.json([]); // Not working this day

        // 2.1 Horario de apertura DE ESTA clínica.
        // Antes: `db.shop.findFirst()`, que devolvía una clínica arbitraria de toda la
        // base — el horario aplicado podía ser el de otro negocio.
        const shopAvailability = await db.shopAvailability.findFirst({
            where: { shopId: activeShopId, dayOfWeek }
        });
        if (!shopAvailability) return NextResponse.json([]); // Shop closed this day

        // 3. Get existing Appointments for this day
        const appointments = await db.appointment.findMany({
            where: {
                professionalId,
                startTime: { gte: startOfDay(date), lte: endOfDay(date) },
                status: { not: "CANCELLED" }
            }
        });

        // 4. Get Time Blocks (Breaks/Vacations) for this day
        const blocks = await db.timeBlock.findMany({
            where: {
                professionalId,
                startTime: { lte: endOfDay(date) }, endTime: { gt: startOfDay(date) }
            }
        });

        // 5. Calculate Slots
        const slots: string[] = [];

        // Determine Effective Range
        const [shopStartH, shopStartM] = shopAvailability.startTime.split(":").map(Number);
        const [shopEndH, shopEndM] = shopAvailability.endTime.split(":").map(Number);

        const [professionalStartH, professionalStartM] = availability.startTime.split(":").map(Number);
        const [professionalEndH, professionalEndM] = availability.endTime.split(":").map(Number);

        // Effective Start (Intersection)
        const effectiveStartH = Math.max(shopStartH, professionalStartH);
        const effectiveStartM = Math.max(shopStartM, professionalStartM);

        // Effective End (Intersection)
        const effectiveEndH = Math.min(shopEndH, professionalEndH);
        const effectiveEndM = Math.min(shopEndM, professionalEndM);

        let currentSlot = setMinutes(setHours(startOfDay(date), effectiveStartH), effectiveStartM);
        const dayEnd = setMinutes(setHours(startOfDay(date), effectiveEndH), effectiveEndM);

        const totalDuration = service.duration + service.bufferTime;

        while (isBefore(currentSlot, dayEnd)) {
            const slotEnd = addMinutes(currentSlot, totalDuration);

            if (isAfter(slotEnd, dayEnd)) break;

            // Check overlap with appointments
            const hasAptOverlap = appointments.some(apt =>
                areIntervalsOverlapping(
                    { start: currentSlot, end: slotEnd },
                    { start: new Date(apt.startTime), end: new Date(apt.endTime) }
                )
            );

            // Check overlap with time blocks
            const hasBlockOverlap = blocks.some(block =>
                areIntervalsOverlapping(
                    { start: currentSlot, end: slotEnd },
                    { start: new Date(block.startTime), end: new Date(block.endTime) }
                )
            );

            if (!hasAptOverlap && !hasBlockOverlap) {
                slots.push(format(currentSlot, "HH:mm"));
            }

            // Move to next 30 min interval or service duration? 
            // Cal.com usually shows intervals (e.g., every 15 or 30 mins)
            currentSlot = addMinutes(currentSlot, 30);
        }

        return NextResponse.json(slots);
    } catch (error) {
        console.error("Slot Calculation Error:", error);
        return NextResponse.json({ error: "Failed to calculate slots" }, { status: 500 });
    }
    }, request as any);
}
