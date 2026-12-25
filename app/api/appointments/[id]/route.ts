import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { withAuth, withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";
import { pushAppointmentToCalendar, deleteAppointmentFromCalendar } from "@/lib/integrations/google-calendar";
import { notifyOwnerCancellation } from "@/lib/whatsapp/owner-notifier";
import { recordOutcome } from "@/lib/outcomes/events";
import { releaseSlot } from "@/lib/gapfill/engine";
import { pmsSlotFree, pushAppointmentChange } from "@/lib/pms/push";
import { ownProfessionalIds, ownsProfessional } from "@/lib/auth/scope";
import { receptionAppointment } from "@/lib/auth/reception-access";
import type { Role, Prisma } from "@prisma/client";
import { applyWaitingRoomAction, WAITING_ROOM_ACTIONS, type WaitingRoomAction } from "@/lib/waiting-room";

/**
 * PATCH /api/appointments/[id]
 * Update an appointment
 * Requires: ORG_ADMIN, TEAM_LEADER, or PROFESSIONAL role
 * Security: Only appointments from user's shop can be updated
 */
export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const { id } = await params;
            const data = await request.json();

            const shopId = authUser.shopId; // 🔒 SECURITY: User's shop ID

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            // Verify appointment belongs to user's shop
            const existingAppointment = await db.appointment.findFirst({
                where: {
                    id,
                    shopId, // 🔒 SECURITY: Must belong to user's shop
                }
            });

            // La cita de otro profesional responde igual que una que no existe.
            if (!existingAppointment || !ownsProfessional(await ownProfessionalIds(db, authUser), existingAppointment.professionalId)) {
                return NextResponse.json(
                    { error: "Appointment not found" },
                    { status: 404 }
                );
            }

            // If updating service, verify it belongs to user's shop
            if (data.serviceId) {
                const service = await db.service.findFirst({
                    where: {
                        id: data.serviceId,
                        shopId, // 🔒 SECURITY: Service must belong to user's shop
                    }
                });

                if (!service) {
                    return NextResponse.json(
                        { error: "Service not found" },
                        { status: 404 }
                    );
                }
            }

            // Build update payload — only include defined fields
            const updateData: Record<string, any> = {};
            if (data.clientName !== undefined)     updateData.clientName     = data.clientName;
            if (data.clientWhatsApp !== undefined) updateData.clientWhatsApp = data.clientWhatsApp;
            if (data.serviceId !== undefined)      updateData.serviceId      = data.serviceId;
            if (data.startTime !== undefined) {
                updateData.startTime = new Date(data.startTime);

                // T17: reprogramar reinicia los recordatorios.
                //
                // El cron busca citas con la marca del ciclo en `null`. Si se mueve una
                // cita del lunes al viernes y el aviso de 24 h ya salió, sin limpiar las
                // marcas el paciente **no recibe ningún recordatorio de la hora nueva**:
                // el sistema cree que ya avisó, y avisó de una hora que ya no existe.
                //
                // Se comparan los instantes, no las referencias: guardar el mismo valor
                // no es reprogramar, y reiniciar por una edición de notas reenviaría un
                // recordatorio que el paciente ya recibió.
                const nuevaHora = updateData.startTime.getTime();
                if (nuevaHora !== existingAppointment.startTime.getTime()) {
                    updateData.reminder24hSentAt = null;
                    updateData.reminder6hSentAt = null;
                    updateData.reminder2hSentAt = null;
                    updateData.reminder1hSentAt = null;
                }
            }
            if (data.endTime !== undefined)        updateData.endTime        = new Date(data.endTime);
            if (typeof data.advanceOptIn === 'boolean' && data.advanceOptIn !== existingAppointment.advanceOptIn) {
                updateData.advanceOptIn = data.advanceOptIn;
                updateData.advanceOptInAt = data.advanceOptIn ? new Date() : null;
            }
            if (data.status !== undefined)         updateData.status         = data.status;
            if (data.status === 'CANCELLED' && existingAppointment.status !== 'CANCELLED') updateData.cancelledAt = new Date();

            // Sala de espera: llegada, llamada a consulta, atendida, no vino.
            if (data.waitingRoom !== undefined) {
                if (!WAITING_ROOM_ACTIONS.includes(data.waitingRoom)) {
                    return NextResponse.json({ error: 'Invalid waitingRoom action' }, { status: 400 });
                }
                const result = applyWaitingRoomAction(
                    data.waitingRoom as WaitingRoomAction,
                    { status: existingAppointment.status, arrivedAt: existingAppointment.arrivedAt },
                    new Date(),
                );
                if (!result.ok) {
                    return NextResponse.json({ error: result.error }, { status: 409 });
                }
                Object.assign(updateData, result.data);
                // Los efectos de estado de más abajo (asistencia, calendario) leen `data.status`.
                if (result.data.status) data.status = result.data.status;
            }

            // Payment tracking: CASH | CARD | TRANSFER | DEBT | MEMBERSHIP
            const VALID_PAYMENT_METHODS = ['CASH', 'CARD', 'TRANSFER', 'DEBT', 'MEMBERSHIP'];
            if (data.paymentMethod !== undefined) {
                if (!VALID_PAYMENT_METHODS.includes(data.paymentMethod)) {
                    return NextResponse.json({ error: 'Invalid paymentMethod' }, { status: 400 });
                }
                updateData.paymentMethod = data.paymentMethod;
            }
            if (data.paidAmountMinor !== undefined) {
                const amount = Number(data.paidAmountMinor);
                if (!Number.isFinite(amount) || amount < 0) {
                    return NextResponse.json({ error: 'paidAmount must be a non-negative number' }, { status: 400 });
                }
                updateData.paidAmountMinor = amount;
            }
            if (data.paidAt !== undefined) updateData.paidAt = data.paidAt ? new Date(data.paidAt) : null;

            // Membership redemption: validate the assignment is active and belongs to this shop+client
            if (data.clientMembershipId !== undefined) {
                if (data.clientMembershipId === null) {
                    updateData.clientMembershipId = null;
                } else {
                    const membership = await db.clientMembership.findFirst({
                        where: { id: data.clientMembershipId, shopId },
                        include: { plan: true },
                    });
                    if (!membership) {
                        return NextResponse.json({ error: 'Membership not found' }, { status: 404 });
                    }
                    if (membership.status !== 'ACTIVE') {
                        return NextResponse.json({ error: `Membership is ${membership.status}` }, { status: 400 });
                    }
                    if (membership.servicesRemaining <= 0) {
                        return NextResponse.json({ error: 'No services remaining' }, { status: 400 });
                    }
                    if (membership.expiresAt && membership.expiresAt < new Date()) {
                        return NextResponse.json({ error: 'Membership expired' }, { status: 400 });
                    }
                    if (membership.clientId !== existingAppointment.clientId) {
                        return NextResponse.json({ error: 'Membership belongs to a different client' }, { status: 400 });
                    }
                    // Plan-level service applicability check
                    const allowedIds = membership.plan.applicableServiceIds;
                    const targetServiceId = data.serviceId ?? existingAppointment.serviceId;
                    if (allowedIds.length > 0 && !allowedIds.includes(targetServiceId)) {
                        return NextResponse.json({ error: 'This plan does not cover this service' }, { status: 400 });
                    }
                    updateData.clientMembershipId = data.clientMembershipId;
                    updateData.paymentMethod = 'MEMBERSHIP';
                    updateData.paidAmountMinor = 0;
                    updateData.paidAt = updateData.paidAt ?? new Date();
                }
            }

            // La hora nueva también tiene que estar libre en el programa de la clínica.
            if (updateData.startTime && updateData.startTime.getTime() !== existingAppointment.startTime.getTime()) {
                const end = updateData.endTime ?? existingAppointment.endTime;
                const from = updateData.endTime ? updateData.startTime : existingAppointment.startTime;
                const free = await pmsSlotFree(db as never, {
                    shopId,
                    professionalId: existingAppointment.professionalId,
                    startsAt: updateData.startTime,
                    minutes: Math.round((end.getTime() - from.getTime()) / 60_000),
                    ignoreAppointmentId: id,
                });
                if (!free) {
                    return NextResponse.json({ error: 'Esa hora no está libre en el programa de la clínica.' }, { status: 409 });
                }
            }

            const appointment = await db.appointment.update({
                where: { id },
                data: updateData,
                include: {
                    service: true,
                    client: true,
                    professional: true,
                }
            });

            await pushAppointmentChange(db as never, id);

            // If we just redeemed a membership, decrement the counter and update its status
            if (updateData.clientMembershipId && existingAppointment.clientMembershipId !== updateData.clientMembershipId) {
                const updated = await db.clientMembership.update({
                    where: { id: updateData.clientMembershipId },
                    data: { servicesRemaining: { decrement: 1 } },
                });
                if (updated.servicesRemaining <= 0) {
                    await db.clientMembership.update({
                        where: { id: updated.id },
                        data: { status: 'EXHAUSTED' },
                    });
                }
            }

            // ── Eventos de resultado (T42) ────────────────────────────────────
            //
            // Se registran aquí, después del `update`, porque hasta ahora no se sabía el
            // resultado real. Y se registran **por separado**: asistir y pagar son dos
            // hechos, y la diferencia entre reservas y asistencias es justo la métrica
            // que importa.
            //
            // `recordOutcome` es idempotente por `(shopId, kind, sourceType, sourceId)`,
            // así que reabrir la cita y volver a guardar no duplica nada.
            //
            // Nunca bloquea la respuesta: un fallo al contabilizar no puede impedir que
            // se guarde una cita. Se pierde una métrica, no el trabajo de la clínica.
            if (data.status === 'COMPLETED') {
                recordOutcome(db as never, { shopId }, {
                    kind: 'attendance',
                    sourceType: 'appointment',
                    sourceId: id,
                    occurredAt: appointment.startTime,
                }).catch((err) => console.error('[outcomes] attendance:', err?.message));
            }

            // Solo lo **cobrado**. Un presupuesto no es un ingreso, y una redención de
            // bono con `paidAmountMinor: 0` tampoco lo es: no entró dinero ahora.
            //
            // La moneda se lee de la clínica: sumar importes sin ella mezcla países.
            if (appointment.paidAt && (appointment.paidAmountMinor ?? 0) > 0) {
                db.shop.findUnique({ where: { id: shopId }, select: { currency: true } })
                    .then((s) => recordOutcome(db as never, { shopId }, {
                        kind: 'payment',
                        sourceType: 'appointment',
                        sourceId: id,
                        occurredAt: appointment.paidAt!,
                        amountMinor: appointment.paidAmountMinor!,
                        currency: s?.currency ?? null,
                    }))
                    .catch((err) => console.error('[outcomes] payment:', err?.message));
            }

            // 📅 Sync to Google Calendar (fire-and-forget)
            if (data.status === 'CANCELLED' || data.status === 'NO_SHOW') {
                deleteAppointmentFromCalendar(id).catch((err) =>
                    console.error("Google Calendar delete error:", err)
                );
                // ── Hueco liberado: el motor de llenado lo ofrece (lib/gapfill) ──
                //
                // Primero a la lista de espera y después a quien pidió adelantar su cita.
                // Solo en CANCELLED, no en NO_SHOW: una ausencia se detecta cuando la cita
                // ya pasó, así que no hay hueco futuro que ofrecer. Nunca tumba la
                // respuesta: la cita ya está cancelada.
                if (data.status === 'CANCELLED' && existingAppointment.status !== 'CANCELLED') {
                    await releaseSlot(db as never, {
                        shopId,
                        professionalId: existingAppointment.professionalId,
                        serviceId: existingAppointment.serviceId,
                        locationId: existingAppointment.locationId,
                        startTime: existingAppointment.startTime,
                        endTime: existingAppointment.endTime,
                        reason: 'cancellation',
                        sourceAppointmentId: id,
                    });
                }

                // 🔔 Notify owner of cancellation (fire-and-forget, cancelled only)
                if (data.status === 'CANCELLED') {
                    notifyOwnerCancellation({
                        shopId,
                        appointmentId: id,
                        clientName: appointment.clientName,
                        serviceName: appointment.service?.name ?? 'servicio',
                        date: appointment.startTime,
                    }).catch((err) => console.error("Owner cancellation notify error:", err));
                }
            } else {
                pushAppointmentToCalendar(id).catch((err) =>
                    console.error("Google Calendar sync error:", err)
                );
                // Reprogramar deja libre la hora antigua: también se ofrece.
                const movedFrom = existingAppointment.startTime.getTime();
                if (
                    existingAppointment.status !== 'CANCELLED'
                    && (appointment.startTime.getTime() !== movedFrom || appointment.professionalId !== existingAppointment.professionalId)
                ) {
                    await releaseSlot(db as never, {
                        shopId,
                        professionalId: existingAppointment.professionalId,
                        serviceId: existingAppointment.serviceId,
                        locationId: existingAppointment.locationId,
                        startTime: existingAppointment.startTime,
                        endTime: existingAppointment.endTime,
                        reason: 'reschedule',
                        sourceAppointmentId: id,
                    });
                }
            }

            // If marked as DEBT (fía), add unpaid balance to client's debt
            if (data.paymentMethod === 'DEBT' && appointment.clientId) {
                // Toda la aritmética de esta ruta va en unidades menores (enteros).
                const servicePriceMinor = appointment.service?.priceMinor ?? 0;
                const amountPaid   = data.paidAmountMinor ?? 0;
                const debtAdded    = servicePriceMinor - amountPaid;
                if (debtAdded > 0) {
                    await db.client.update({
                        where: { id: appointment.clientId },
                        data: { debtAmountMinor: { increment: debtAdded } }
                    });
                }
            }

            return NextResponse.json(authUser.role === 'RECEPTIONIST' ? receptionAppointment(appointment) : appointment);
        } catch (error) {
            console.error("Update Appointment Error:", error);
            return NextResponse.json(
                { error: "Failed to update appointment" },
                { status: 500 }
            );
        }
    }, request as any, ['ORG_ADMIN', 'TEAM_LEADER', 'PROFESSIONAL', 'RECEPTIONIST'] as Role[]);
}

/**
 * DELETE /api/appointments/[id]
 * Delete an appointment
 * Requires: ORG_ADMIN or TEAM_LEADER role
 * Security: Only appointments from user's shop can be deleted
 */
export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const { id } = await params;

            const shopId = authUser.shopId; // 🔒 SECURITY: User's shop ID

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            // Verify appointment belongs to user's shop
            const existingAppointment = await db.appointment.findFirst({
                where: {
                    id,
                    shopId, // 🔒 SECURITY: Must belong to user's shop
                }
            });

            if (!existingAppointment) {
                return NextResponse.json(
                    { error: "Appointment not found" },
                    { status: 404 }
                );
            }

            // 📅 Remove from Google Calendar before deleting
            await deleteAppointmentFromCalendar(id).catch((err) =>
                console.error("Google Calendar delete error:", err)
            );

            // Delete appointment
            await db.appointment.delete({
                where: { id }
            });
            await pushAppointmentChange(db as never, id);

            // Una cita futura borrada deja el hueco libre: se ofrece como una cancelación.
            if (existingAppointment.status !== 'CANCELLED') {
                await releaseSlot(db as never, {
                    shopId,
                    professionalId: existingAppointment.professionalId,
                    serviceId: existingAppointment.serviceId,
                    locationId: existingAppointment.locationId,
                    startTime: existingAppointment.startTime,
                    endTime: existingAppointment.endTime,
                    reason: 'deletion',
                });
            }

            return NextResponse.json({ message: "Appointment deleted" });
        } catch (error) {
            console.error("Delete Appointment Error:", error);
            return NextResponse.json(
                { error: "Failed to delete appointment" },
                { status: 500 }
            );
        }
    }, request as any, ['ORG_ADMIN', 'TEAM_LEADER'] as Role[]);
}
