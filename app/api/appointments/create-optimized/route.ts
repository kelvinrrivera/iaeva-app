import { NextResponse } from "next/server";
import { withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";
import { db } from "@/lib/database";
import { pushAppointmentToCalendar } from "@/lib/integrations/google-calendar";
import { toBookingErrorResponse } from "@/lib/booking/errors";
import { createBooking } from "@/lib/booking/service";
import type { Role } from "@prisma/client";

interface CreateOptimizedAppointmentRequest {
    serviceId: string;
    date: string;
    time: string;
    professionalId: string;
    clientName: string;
    clientWhatsApp: string;
    notes?: string;
}

/**
 * POST /api/appointments/create-optimized
 * Crea una cita optimizada seleccionada por el chatbot
 * Incluye validación de disponibilidad y analytics
 */
export async function POST(request: Request) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const data: CreateOptimizedAppointmentRequest = await request.json();

            // Validar campos requeridos
            const { serviceId, date, time, professionalId, clientName, clientWhatsApp } = data;

            if (!serviceId || !date || !time || !professionalId || !clientName || !clientWhatsApp) {
                return NextResponse.json(
                    { error: "Missing required fields" },
                    { status: 400 }
                );
            }

            const shopId = authUser.shopId;
            if (!shopId) {
                return NextResponse.json(
                    { error: "Shop not found" },
                    { status: 404 }
                );
            }

            // 1. Obtener servicio
            const service = await db.service.findFirst({
                where: {
                    id: serviceId,
                    shopId
                }
            });

            if (!service) {
                return NextResponse.json(
                    { error: "Service not found" },
                    { status: 404 }
                );
            }

            // 2. Obtener profesional
            const professional = await db.professional.findFirst({
                where: {
                    id: professionalId,
                    shopId
                }
            });

            if (!professional) {
                return NextResponse.json(
                    { error: "Professional not found" },
                    { status: 404 }
                );
            }

            // 3. Parsear fecha y hora
            const [hours, minutes] = time.split(':').map(Number);
            const startTime = new Date(`${date}T${time.padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`);
            const endTime = new Date(startTime.getTime() + (service.duration + service.bufferTime) * 60000);

            // 4. Verificar disponibilidad
            const existingAppointment = await db.appointment.findFirst({
                where: {
                    professionalId,
                    status: { not: 'CANCELLED' },
                    OR: [
                        {
                            AND: [
                                { startTime: { lte: startTime } },
                                { endTime: { gt: startTime } }
                            ]
                        },
                        {
                            AND: [
                                { startTime: { lt: endTime } },
                                { endTime: { gte: endTime } }
                            ]
                        },
                        {
                            AND: [
                                { startTime: { gte: startTime } },
                                { endTime: { lte: endTime } }
                            ]
                        }
                    ]
                }
            });

            if (existingAppointment) {
                return NextResponse.json(
                    {
                        error: "Time slot no longer available",
                        details: "Este horario ya fue reservado. Por favor selecciona otro."
                    },
                    { status: 409 }
                );
            }

            // 5. Encontrar o crear cliente
            let client = await db.client.findFirst({
                where: {
                    phoneNumber: clientWhatsApp,
                    shopId
                }
            });

            if (!client) {
                client = await db.client.create({
                    data: {
                        name: clientName,
                        phoneNumber: clientWhatsApp,
                        shopId
                    }
                });
            }

            // 6. Crear cita a través del servicio único de reservas (T10).
            //
            // La comprobación de solape del paso 4 sigue siendo útil para responder pronto,
            // pero tiene una ventana de carrera. El servicio se apoya en la restricción de
            // exclusión de la base de datos, que es la garantía real.
            const booking = await createBooking(db, { shopId }, {
                professionalId,
                serviceId,
                clientName,
                clientPhone: clientWhatsApp,
                startTime,
                notes: data.notes || `Agendado vía Chatbot IA - Horario optimizado`,
            });

            if (!booking.ok) {
                const status = booking.code === 'SLOT_TAKEN' ? 409
                    : booking.code === 'FORBIDDEN' ? 404
                    : 400;
                return NextResponse.json(
                    { error: booking.code, code: booking.code },
                    { status }
                );
            }

            const appointment = await db.appointment.findUniqueOrThrow({
                where: { id: booking.appointmentId },
                include: {
                    service: true,
                    client: true,
                    professional: true
                }
            });

            // 📅 Sync to Google Calendar (fire-and-forget)
            pushAppointmentToCalendar(appointment.id).catch((err) =>
                console.error("Google Calendar sync error:", err)
            );

            // 7. Analytics de optimización
            const dayStart = new Date(date);
            dayStart.setHours(0, 0, 0, 0);
            const dayEnd = new Date(date);
            dayEnd.setHours(23, 59, 59, 999);

            const dayAppointments = await db.appointment.findMany({
                where: {
                    shopId,
                    startTime: { gte: dayStart, lte: dayEnd },
                    status: { not: 'CANCELLED' }
                },
                include: { service: true }
            });

            // Calcular ocupación del día
            const totalBookedMinutes = dayAppointments.reduce((sum, apt) => {
                const aptService = apt.service || service;
                return sum + aptService.duration + aptService.bufferTime;
            }, 0);

            const shopAvailability = await db.shopAvailability.findFirst({
                where: {
                    shopId,
                    dayOfWeek: dayStart.getDay()
                }
            });

            let occupancyRate = 0;
            if (shopAvailability) {
                const [startH, startM] = shopAvailability.startTime.split(':').map(Number);
                const [endH, endM] = shopAvailability.endTime.split(':').map(Number);
                const totalMinutes = (endH * 60 + endM) - (startH * 60 + startM);
                occupancyRate = (totalBookedMinutes / totalMinutes) * 100;
            }

            console.log('[Create Optimized Appointment]', {
                appointmentId: appointment.id,
                optimizationScore: 'calculated',
                dayOccupancy: `${occupancyRate.toFixed(1)}%`,
                gapFilling: 'analyzed'
            });

            return NextResponse.json({
                success: true,
                appointment,
                optimization: {
                    dayOccupancy: Math.round(occupancyRate),
                    totalAppointments: dayAppointments.length,
                    message: occupancyRate > 80
                        ? "¡Excelente! Día con alta ocupación 🎉"
                        : occupancyRate > 50
                        ? "Buen horario, ayudando a llenar el día 💪"
                        : "¡Gracias por agendar! Ayudando a optimizar el calendario 📅"
                }
            });

        } catch (error) {
            // DEF-001: la restricción de exclusión en BD es la defensa real contra la
            // doble reserva. Cuando dispara, la petición perdió una carrera legítima: el
            // hueco se ocupó primero. Eso es 409, no 500 — el servidor no falló, y un 500
            // invitaría al cliente a reintentar como si fuera un fallo transitorio.
            const conflict = toBookingErrorResponse(error);
            if (conflict) {
                return NextResponse.json(conflict.body, { status: conflict.status });
            }

            console.error("[Create Optimized Appointment] Error:", error);
            return NextResponse.json(
                { error: "Failed to create appointment" },
                { status: 500 }
            );
        }
    }, request as any, ['ORG_ADMIN', 'TEAM_LEADER', 'PROFESSIONAL'] as Role[]);
}
