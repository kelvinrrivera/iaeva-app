/**
 * Operaciones de citas de la API pública.
 *
 * Crear pasa por `createBooking` —la misma regla única que usan el asistente y el panel—.
 * Reprogramar y cambiar de estado aplican aquí las mismas comprobaciones y efectos que
 * `app/api/appointments/[id]` (recordatorios, lista de espera, asistencia, calendario).
 */

import type { AppointmentStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import {
  createBooking,
  hasBlockingOverlap,
  isWithinBusinessHours,
} from '@/lib/booking/service';
import { isSlotOverlapError } from '@/lib/booking/errors';
import { normalizePhone } from '@/lib/phone';
import { parseApiDateTime } from '@/lib/time/zoned';
import { recordOutcome } from '@/lib/outcomes/events';
import { releaseSlot } from '@/lib/gapfill/engine';
import { pmsSlotFree, pushAppointmentChange } from '@/lib/pms/push';
import { pushAppointmentToCalendar, deleteAppointmentFromCalendar } from '@/lib/integrations/google-calendar';
import {
  ApiError,
  conflictExternalId,
  idFilter,
  invalid,
  isUniqueViolation,
  notFound,
  optionalString,
  requiredString,
  withApiSource,
  type ApiContext,
} from './http';
import { appointmentInclude, serializeAppointment } from './serialize';

const BOOKING_ERRORS: Record<string, ApiError> = {
  SLOT_TAKEN: new ApiError(409, 'slot_unavailable', 'Ese horario ya está ocupado o bloqueado para este profesional.'),
  OUTSIDE_BUSINESS_HOURS: new ApiError(
    422,
    'outside_business_hours',
    'La cita queda fuera del horario configurado. Envía "allow_outside_hours": true si tu sistema lo permite.',
  ),
  INVALID_TIME: new ApiError(422, 'validation_error', 'La hora de inicio no es válida.'),
  FORBIDDEN: new ApiError(404, 'not_found', 'Servicio o profesional no encontrado.'),
};

/** Estados que un integrador puede fijar por PATCH. Cancelar tiene su propia ruta. */
const SETTABLE_STATUS: Record<string, AppointmentStatus> = {
  scheduled: 'SCHEDULED',
  confirmed: 'CONFIRMED',
  in_progress: 'IN_PROGRESS',
  completed: 'COMPLETED',
  no_show: 'NO_SHOW',
};

export async function resolveRef(
  ctx: ApiContext,
  kind: 'service' | 'professional',
  raw: unknown,
  field: string,
): Promise<string> {
  if (typeof raw !== 'string' || !raw.trim()) throw invalid(`Falta «${field}».`, { field });
  const where = { ...idFilter(raw.trim()), shopId: ctx.shop.id };
  const row =
    kind === 'service'
      ? await prisma.service.findFirst({ where, select: { id: true } })
      : await prisma.professional.findFirst({ where, select: { id: true } });
  if (!row) throw new ApiError(404, 'not_found', `«${field}» no corresponde a ningún ${kind === 'service' ? 'servicio' : 'profesional'} de esta clínica.`, { field });
  return row.id;
}

export async function loadAppointment(ctx: ApiContext, rawId: string) {
  const a = await prisma.appointment.findFirst({
    where: { ...idFilter(rawId), shopId: ctx.shop.id },
    include: appointmentInclude,
  });
  if (!a) throw notFound('Cita');
  return a;
}

export async function createAppointment(ctx: ApiContext, body: Record<string, unknown>, idempotencyKey: string | null) {
  const tz = ctx.shop.timezone;
  const serviceId = await resolveRef(ctx, 'service', body.service_id, 'service_id');
  const professionalId = await resolveRef(ctx, 'professional', body.professional_id, 'professional_id');
  const start = parseApiDateTime(body.start, tz);
  if (!start) throw invalid('«start» debe ser una fecha-hora ISO 8601, p. ej. "2026-12-15T09:30:00-04:00".', { field: 'start' });

  const externalId = optionalString(body, 'external_id', 200) ?? undefined;
  const notes = optionalString(body, 'notes', 2000) ?? undefined;

  // ── Paciente: existente por id, o datos para crearlo o reutilizarlo ─────
  let name: string;
  let phone: string;
  if (body.patient_id !== undefined) {
    if (typeof body.patient_id !== 'string') throw invalid('«patient_id» debe ser texto.', { field: 'patient_id' });
    const c = await prisma.client.findFirst({
      where: { ...idFilter(body.patient_id), shopId: ctx.shop.id },
      select: { name: true, phoneNumber: true },
    });
    if (!c) throw new ApiError(404, 'not_found', '«patient_id» no corresponde a ningún paciente.', { field: 'patient_id' });
    name = c.name || 'Paciente';
    phone = c.phoneNumber;
  } else {
    const p = body.patient;
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      throw invalid('Indica «patient_id» o un objeto «patient» con «name» y «phone».', { field: 'patient' });
    }
    const pr = p as Record<string, unknown>;
    name = requiredString(pr, 'name', 200);
    const normalized = normalizePhone(requiredString(pr, 'phone', 40), ctx.shop.country);
    if (!normalized) throw invalid('«patient.phone» no es un teléfono válido. Usa formato internacional, p. ej. +18095551234.', { field: 'patient.phone' });
    phone = normalized;
    const patientExternalId = optionalString(pr, 'external_id', 200) ?? undefined;

    // Se crea o completa el paciente aquí, con origen `api`, para que el evento
    // `patient.created` llegue marcado y el sistema de la clínica no lo duplique.
    await withApiSource(async (tx) => {
      const existing = await tx.client.findUnique({
        where: { shopId_phoneNumber: { shopId: ctx.shop.id, phoneNumber: phone } },
        select: { id: true, externalId: true, name: true },
      });
      try {
        if (!existing) {
          await tx.client.create({
            data: { shopId: ctx.shop.id, phoneNumber: phone, name, externalId: patientExternalId },
          });
        } else {
          // `createBooking` actualiza el nombre después; hacerlo aquí deja ese paso sin
          // cambios y el evento sale con el origen correcto.
          const update: Prisma.ClientUpdateInput = {};
          if (existing.name !== name) update.name = name;
          if (patientExternalId && !existing.externalId) update.externalId = patientExternalId;
          if (Object.keys(update).length) await tx.client.update({ where: { id: existing.id }, data: update });
        }
      } catch (e) {
        if (isUniqueViolation(e)) throw conflictExternalId();
        throw e;
      }
    });
  }

  if (body.allow_outside_hours !== undefined && typeof body.allow_outside_hours !== 'boolean') {
    throw invalid('«allow_outside_hours» debe ser true o false.', { field: 'allow_outside_hours' });
  }
  if (body.advance_opt_in !== undefined && typeof body.advance_opt_in !== 'boolean') {
    throw invalid('«advance_opt_in» debe ser true o false.', { field: 'advance_opt_in' });
  }

  // Un external_id ya usado devuelve esa cita: reenviar la misma cita es idempotente.
  if (externalId) {
    const existing = await prisma.appointment.findFirst({
      where: { shopId: ctx.shop.id, externalId },
      include: appointmentInclude,
    });
    if (existing) return { created: false, appointment: serializeAppointment(existing, tz) };
  }

  let result;
  try {
    result = await createBooking(prisma as never, { shopId: ctx.shop.id }, {
      professionalId,
      serviceId,
      clientName: name,
      clientPhone: phone,
      startTime: start,
      notes,
      externalId,
      source: 'api',
      idempotencyKey: idempotencyKey ? `api:${idempotencyKey}` : undefined,
      skipBusinessHours: body.allow_outside_hours === true,
      advanceOptIn: body.advance_opt_in === true,
    });
  } catch (e) {
    if (externalId && isUniqueViolation(e)) throw conflictExternalId();
    throw e;
  }
  if (!result.ok) throw BOOKING_ERRORS[result.code];

  const row = await loadAppointment(ctx, result.appointmentId);
  if (!result.reused) {
    pushAppointmentToCalendar(row.id).catch(() => undefined);
  }
  return { created: !result.reused, appointment: serializeAppointment(row, tz) };
}

export async function updateAppointment(ctx: ApiContext, rawId: string, body: Record<string, unknown>) {
  const tz = ctx.shop.timezone;
  const current = await loadAppointment(ctx, rawId);
  const data: Prisma.AppointmentUncheckedUpdateInput = {};

  // ── Reprogramar ─────────────────────────────────────────────────────────
  const moves = body.start !== undefined || body.professional_id !== undefined || body.service_id !== undefined;
  if (moves) {
    if (current.status === 'CANCELLED') {
      throw new ApiError(409, 'appointment_cancelled', 'No se puede reprogramar una cita cancelada. Crea una nueva.');
    }
    const start = body.start !== undefined ? parseApiDateTime(body.start, tz) : current.startTime;
    if (!start) throw invalid('«start» debe ser una fecha-hora ISO 8601.', { field: 'start' });
    const professionalId = body.professional_id !== undefined
      ? await resolveRef(ctx, 'professional', body.professional_id, 'professional_id')
      : current.professionalId;
    const serviceId = body.service_id !== undefined
      ? await resolveRef(ctx, 'service', body.service_id, 'service_id')
      : current.serviceId;

    const service = await prisma.service.findFirst({
      where: { id: serviceId, shopId: ctx.shop.id },
      select: { duration: true, bufferTime: true },
    });
    if (!service) throw notFound('Servicio');
    const end = new Date(start.getTime() + (service.duration + (service.bufferTime ?? 0)) * 60_000);

    if (body.allow_outside_hours !== true) {
      const ok = await isWithinBusinessHours(prisma as never, { shopId: ctx.shop.id, professionalId, startsAt: start, endsAt: end });
      if (!ok) throw BOOKING_ERRORS.OUTSIDE_BUSINESS_HOURS;
    }
    if (await hasBlockingOverlap(prisma as never, { shopId: ctx.shop.id, professionalId, startsAt: start, endsAt: end })) {
      throw BOOKING_ERRORS.SLOT_TAKEN;
    }

    if (start.getTime() !== current.startTime.getTime() || professionalId !== current.professionalId) {
      const minutes = service.duration + (service.bufferTime ?? 0);
      if (!(await pmsSlotFree(prisma as never, { shopId: ctx.shop.id, professionalId, startsAt: start, minutes, ignoreAppointmentId: current.id }))) {
        throw BOOKING_ERRORS.SLOT_TAKEN;
      }
    }

    Object.assign(data, { startTime: start, endTime: end, professionalId, serviceId });
    if (start.getTime() !== current.startTime.getTime()) {
      // T17: la hora nueva necesita sus propios recordatorios.
      Object.assign(data, {
        reminder24hSentAt: null,
        reminder6hSentAt: null,
        reminder2hSentAt: null,
        reminder1hSentAt: null,
      });
    }
  }

  // ── Estado ──────────────────────────────────────────────────────────────
  let newStatus: AppointmentStatus | undefined;
  if (body.status !== undefined) {
    if (body.status === 'cancelled') {
      throw invalid('Para cancelar usa POST /v1/appointments/{id}/cancel.', { field: 'status' });
    }
    newStatus = typeof body.status === 'string' ? SETTABLE_STATUS[body.status] : undefined;
    if (!newStatus) {
      throw invalid(`«status» debe ser uno de: ${Object.keys(SETTABLE_STATUS).join(', ')}.`, { field: 'status' });
    }
    if (current.status === 'CANCELLED') {
      throw new ApiError(409, 'appointment_cancelled', 'La cita está cancelada.');
    }
    data.status = newStatus;
  }

  if (body.advance_opt_in !== undefined) {
    if (typeof body.advance_opt_in !== 'boolean') throw invalid('«advance_opt_in» debe ser true o false.', { field: 'advance_opt_in' });
    if (body.advance_opt_in !== current.advanceOptIn) {
      Object.assign(data, { advanceOptIn: body.advance_opt_in, advanceOptInAt: body.advance_opt_in ? new Date() : null });
    }
  }

  const notes = optionalString(body, 'notes', 2000);
  if (notes !== undefined) data.notes = notes;
  const externalId = optionalString(body, 'external_id', 200);
  if (externalId !== undefined) data.externalId = externalId;

  if (Object.keys(data).length === 0) {
    return serializeAppointment(current, tz);
  }

  try {
    await withApiSource((tx) => tx.appointment.update({ where: { id: current.id }, data }));
  } catch (e) {
    if (isSlotOverlapError(e)) throw BOOKING_ERRORS.SLOT_TAKEN;
    if (isUniqueViolation(e)) throw conflictExternalId();
    throw e;
  }

  await pushAppointmentChange(prisma as never, current.id);
  const updated = await loadAppointment(ctx, current.id);

  // Reprogramar deja libre la hora antigua: la ofrece el motor de llenado.
  if (moves && (updated.startTime.getTime() !== current.startTime.getTime() || updated.professionalId !== current.professionalId)) {
    await releaseSlot(prisma as never, {
      shopId: ctx.shop.id,
      professionalId: current.professionalId,
      serviceId: current.serviceId,
      locationId: current.locationId,
      startTime: current.startTime,
      endTime: current.endTime,
      reason: 'reschedule',
      sourceAppointmentId: current.id,
    });
  }

  // Mismos efectos que el panel.
  if (newStatus === 'COMPLETED' && current.status !== 'COMPLETED') {
    await recordOutcome(prisma as never, { shopId: ctx.shop.id }, {
      kind: 'attendance',
      sourceType: 'appointment',
      sourceId: current.id,
      occurredAt: updated.startTime,
    }).catch(() => undefined);
  }
  if (newStatus === 'NO_SHOW') {
    deleteAppointmentFromCalendar(current.id).catch(() => undefined);
  } else {
    pushAppointmentToCalendar(current.id).catch(() => undefined);
  }

  return serializeAppointment(updated, tz);
}

export async function cancelAppointment(ctx: ApiContext, rawId: string, body: Record<string, unknown>) {
  const tz = ctx.shop.timezone;
  const current = await loadAppointment(ctx, rawId);
  if (current.status === 'CANCELLED') return serializeAppointment(current, tz);

  const reason = optionalString(body, 'reason', 500);
  await withApiSource((tx) =>
    tx.appointment.update({
      where: { id: current.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        ...(reason ? { notes: current.notes ? `${current.notes}\nCancelada: ${reason}` : `Cancelada: ${reason}` } : {}),
      },
    }),
  );

  deleteAppointmentFromCalendar(current.id).catch(() => undefined);
  await pushAppointmentChange(prisma as never, current.id);
  // El hueco liberado lo ofrece el motor de llenado, igual que al cancelar en el panel.
  await releaseSlot(prisma as never, {
    shopId: ctx.shop.id,
    professionalId: current.professionalId,
    serviceId: current.serviceId,
    locationId: current.locationId,
    startTime: current.startTime,
    endTime: current.endTime,
    reason: 'cancellation',
    sourceAppointmentId: current.id,
  });

  return serializeAppointment(await loadAppointment(ctx, current.id), tz);
}
