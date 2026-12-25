import { loadRisks } from "@/lib/noshow/risk";
import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { startOfDay, endOfDay, parseISO } from "date-fns";
import { withAuth, withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";
import { validateCreateAppointment, validateAppointmentQuery } from "@/lib/validations";
import { sendTemplateByPurpose, sanitizeUserText } from "@/lib/whatsapp/sender";
import { pushAppointmentToCalendar } from "@/lib/integrations/google-calendar";
import { toBookingErrorResponse } from "@/lib/booking/errors";
import { createBooking } from "@/lib/booking/service";
import { normalizePhone, phoneLookupVariants, phoneExample } from "@/lib/phone";
import { notifyOwnerNewBooking } from "@/lib/whatsapp/owner-notifier";
import { appointmentScope, ownProfessionalIds, ownsProfessional } from "@/lib/auth/scope";
import { receptionAppointment } from "@/lib/auth/reception-access";
import type { Role, Prisma } from "@prisma/client";

/**
 * GET /api/appointments
 * Get appointments for the authenticated user's shop
 * Query params: date (optional) - Filter by date
 */
export async function GET(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const { searchParams } = new URL(request.url);
            const queryParams = Object.fromEntries(searchParams);

            // Validate query params
            const queryValidation = validateAppointmentQuery(queryParams);
            if (!queryValidation.success) {
                return NextResponse.json(
                    {
                        error: "Invalid query parameters",
                        details: queryValidation.error.issues
                    },
                    { status: 400 }
                );
            }

            const shopId = authUser.shopId; // 🔒 SECURITY: User's shop ID
            if (!shopId) {
                return NextResponse.json({ error: "No shop assigned" }, { status: 403 });
            }

            // Build where clause with shop filter
            const where: Prisma.AppointmentWhereInput = {
                shopId, // 🔒 SECURITY: Always filter by user's shop
                AND: [appointmentScope(await ownProfessionalIds(db, authUser))], // Un profesional, solo las suyas.
            };
            const view = <T extends object>(a: T) => (authUser.role === 'RECEPTIONIST' ? receptionAppointment(a) : a);

            if (queryParams.date) {
                const date = parseISO(queryParams.date);
                where.startTime = {
                    gte: startOfDay(date),
                    lte: endOfDay(date)
                };
            }

            const ranged = !!(queryValidation.data.from && queryValidation.data.to);
            if (ranged) {
                where.startTime = {
                    gte: new Date(queryValidation.data.from!),
                    lt: new Date(queryValidation.data.to!),
                };
            }

            if (queryValidation.data.status) {
                where.status = queryValidation.data.status;
            }

            if (queryValidation.data.professionalId) {
                where.professionalId = queryValidation.data.professionalId;
            }

            if (queryValidation.data.clientId) {
                where.clientId = queryValidation.data.clientId;
            }

            const appointments = await db.appointment.findMany({
                where,
                include: {
                    service: true,
                    client: true,
                    professional: true,
                },
                orderBy: {
                    startTime: "asc"
                },
                // Con rango la agenda necesita todas las citas de la vista, no las 50 primeras.
                take: ranged ? 1000 : (queryValidation.data.limit || 50),
                skip: ranged ? 0 : (queryValidation.data.page ? (queryValidation.data.page - 1) * (queryValidation.data.limit || 50) : 0),
            });

            // Riesgo de ausencia de las citas por venir (lib/noshow/risk.ts). Solo en la vista
            // de agenda: un fallo aquí deja la agenda igual, sin el aviso.
            if (ranged) {
                const now = new Date();
                const upcoming = appointments.filter((a) => a.startTime > now && (a.status === 'SCHEDULED' || a.status === 'CONFIRMED'));
                const risks = await loadRisks(db as never, shopId, upcoming, now).catch(() => new Map());
                return NextResponse.json(appointments.map((a) => (risks.has(a.id) ? { ...view(a), risk: risks.get(a.id) } : view(a))));
            }

            return NextResponse.json(appointments.map(view));
        } catch (error) {
            console.error('Error fetching appointments:', error);
            return NextResponse.json(
                { error: "Failed to fetch appointments" },
                { status: 500 }
            );
        }
    }, request as any);
}

/**
 * POST /api/appointments
 * Create a new appointment for the authenticated user's shop
 * Requires: ORG_ADMIN, TEAM_LEADER, or PROFESSIONAL role
 */
export async function POST(request: Request) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const data = await request.json();

            // ✅ Validate input with Zod
            const validation = validateCreateAppointment(data);
            if (!validation.success) {
                return NextResponse.json(
                    {
                        error: "Validation failed",
                        details: validation.error.issues
                    },
                    { status: 400 }
                );
            }

            const appointmentData = validation.data;
            const shopId = authUser.shopId; // 🔒 SECURITY: Use user's shop ID
            if (!shopId) {
                return NextResponse.json({ error: "No shop assigned" }, { status: 403 });
            }

            // Verify service belongs to user's shop
            const service = await db.service.findFirst({
                where: {
                    id: appointmentData.serviceId,
                    shopId, // 🔒 SECURITY: Service must belong to user's shop
                }
            });

            if (!service) {
                return NextResponse.json(
                    { error: "Service not found" },
                    { status: 404 }
                );
            }

            // Verify professional belongs to user's shop
            const professional = await db.professional.findFirst({
                where: {
                    id: appointmentData.professionalId,
                    shopId, // 🔒 SECURITY: Professional must belong to user's shop
                }
            });

            if (!professional || !ownsProfessional(await ownProfessionalIds(db, authUser), professional.id)) {
                return NextResponse.json(
                    { error: "Professional not found" },
                    { status: 404 }
                );
            }

            // El teléfono se guarda en el formato de WhatsApp (prefijo de país, sin «+»)
            // para que la cita creada a mano y el paciente que escribe por WhatsApp sean
            // la misma ficha y los recordatorios lleguen. Si ya existe con un formato
            // antiguo, se reutiliza esa ficha.
            const shopCountry = (await db.shop.findUnique({ where: { id: shopId }, select: { country: true } }))?.country;
            const normalizedPhone = normalizePhone(appointmentData.clientWhatsApp, shopCountry);
            if (!normalizedPhone) {
                return NextResponse.json(
                    { error: `Teléfono no válido. Ejemplo: ${phoneExample(shopCountry)}`, code: "INVALID_PHONE" },
                    { status: 400 }
                );
            }
            const existingClient = await db.client.findFirst({
                where: {
                    phoneNumber: { in: phoneLookupVariants(normalizedPhone, appointmentData.clientWhatsApp) },
                    shopId, // 🔒 SECURITY: Client must belong to user's shop
                },
                select: { phoneNumber: true },
            });
            const clientPhone = existingClient?.phoneNumber ?? normalizedPhone;

            // Create appointment through the single booking service (T10).
            //
            // Antes esta ruta insertaba directamente y NO comprobaba solapes, además de
            // aceptar `endTime` del cliente. El servicio recalcula el fin con la duración
            // del catálogo y traduce el conflicto a SLOT_TAKEN.
            const booking = await createBooking(db, { shopId }, {
                professionalId: appointmentData.professionalId,
                serviceId: appointmentData.serviceId,
                clientName: appointmentData.clientName,
                clientPhone,
                startTime: new Date(appointmentData.startTime),
                notes: appointmentData.notes,
                source: 'dashboard',
                advanceOptIn: appointmentData.advanceOptIn === true,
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
                    professional: true,
                }
            });

            // Confirmación al paciente con la plantilla aprobada: una cita creada desde la
            // agenda casi nunca cae dentro de la ventana de 24 h, y ahí el texto libre se
            // rechaza. La fecha y la hora van en la zona de la clínica, no en la del servidor.
            try {
                const tzShop = await db.shop.findUnique({ where: { id: shopId }, select: { timezone: true } });
                const timeZone = tzShop?.timezone || 'America/Santo_Domingo';
                const fecha = new Intl.DateTimeFormat('es-DO', { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(appointment.startTime);
                const hora = new Intl.DateTimeFormat('es-DO', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(appointment.startTime);
                const nombre = sanitizeUserText(appointment.clientName, 80) || 'de nuevo';
                const servicio = sanitizeUserText(appointment.service.name, 80);
                await sendTemplateByPurpose({
                    shopId,
                    to: appointment.clientWhatsApp,
                    purpose: 'appointment_confirmed',
                    variables: { '1': nombre, '2': fecha, '3': hora, '4': servicio },
                    fallbackText: `Hola, ${nombre}. Tu cita queda confirmada para el ${fecha} a las ${hora}: ${servicio}. Si necesitas cambiarla, escríbenos por aquí.`,
                });
            } catch (notifyError) {
                console.error("Error sending WhatsApp notification:", notifyError);
                // We don't fail the request if notification fails
            }

            // 📅 Sync to Google Calendar (fire-and-forget)
            pushAppointmentToCalendar(appointment.id).catch((err) =>
                console.error("Google Calendar sync error:", err)
            );

            // 🔔 Notify owner (fire-and-forget)
            notifyOwnerNewBooking({
                shopId,
                appointmentId: appointment.id,
                clientName: appointment.clientName,
                serviceName: appointment.service.name,
                date: appointment.startTime,
                professionalName: appointment.professional.name,
            }).catch((err) => console.error("Owner new booking notify error:", err));

            return NextResponse.json(authUser.role === 'RECEPTIONIST' ? receptionAppointment(appointment) : appointment, { status: 201 });
        } catch (error) {
            // DEF-001. Esta ruta NO comprueba solapes antes de crear, así que la
            // restricción de exclusión en BD es aquí la única defensa. Cuando dispara, el
            // hueco ya estaba ocupado: la respuesta correcta es 409, no 500.
            const conflict = toBookingErrorResponse(error);
            if (conflict) {
                return NextResponse.json(conflict.body, { status: conflict.status });
            }

            console.error("Create Appointment Error:", error);
            return NextResponse.json(
                { error: "Failed to create appointment" },
                { status: 500 }
            );
        }
    }, request as any, ['ORG_ADMIN', 'TEAM_LEADER', 'PROFESSIONAL', 'RECEPTIONIST'] as Role[]);
}
