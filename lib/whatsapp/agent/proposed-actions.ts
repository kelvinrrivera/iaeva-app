/**
 * Cambios de agenda que decide el asistente.
 *
 * En modo automático se hacen al momento; en modo de aprobación se apuntan como propuesta
 * y los ejecuta `lib/inbox/drafts.ts` cuando una persona aprueba.
 */
import type { PrismaClient } from '@prisma/client';
import { createBooking, type BookingFailureCode } from '@/lib/booking/service';
import { releaseSlot, setAdvanceOptIn } from '@/lib/gapfill/engine';
import { pushAppointmentChange } from '@/lib/pms/push';
import type { ScratchState } from './tools';

/** `label` es lo que lee quien aprueba. */
export type ProposedAction = { label: string } & (
  | { type: 'create'; serviceId: string; professionalId: string; startTime: string; clientName: string; forSomeoneElse?: boolean }
  | { type: 'cancel'; appointmentId: string }
  | { type: 'advance'; appointmentId: string; optIn: boolean }
);

/** Apunta una propuesta. El modelo a veces repite la llamada: la misma no entra dos veces. */
export function propose(list: ProposedAction[], action: ProposedAction): void {
  if (!list.some((a) => a.label === action.label)) list.push(action);
}

/** La reserva terminó: el siguiente mensaje empieza de cero. */
export function clearBookingScratch(s: ScratchState): void {
  s.lastSlotsOffered = undefined;
  s.lastSlotsDate = undefined;
  s.lastSlotsRanges = undefined;
  s.serviceConfirmedByClient = false;
  s.serviceId = undefined;
  s.serviceName = undefined;
  s.serviceDuration = undefined;
  s.servicePriceMinor = undefined;
  s.professionalId = undefined;
  s.professionalName = undefined;
  s.confirmShown = undefined;
  s.movingAppointmentId = undefined;
}

type Patient = { shopId: string; phone: string };

/** Cancela una cita del propio paciente y ofrece el horario liberado. Repetirla no hace nada. */
export async function cancelPatientAppointment(
  prisma: PrismaClient, { shopId, phone }: Patient, appointmentId: string,
): Promise<boolean> {
  const appt = await prisma.appointment.findFirst({ where: { id: appointmentId, shopId, clientWhatsApp: phone } });
  if (!appt) return false;
  if (appt.status === 'CANCELLED') return true;
  await prisma.appointment.update({ where: { id: appt.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
  await pushAppointmentChange(prisma, appt.id);
  // El horario liberado se ofrece a la lista de espera y a la cola de adelanto. No lanza.
  if (appt.startTime > new Date()) {
    await releaseSlot(prisma, {
      shopId,
      professionalId: appt.professionalId,
      serviceId: appt.serviceId,
      locationId: appt.locationId,
      startTime: appt.startTime,
      endTime: appt.endTime,
      reason: 'cancellation',
      sourceAppointmentId: appt.id,
    });
  }
  return true;
}

const BOOKING_FAILURE: Record<BookingFailureCode, string> = {
  SLOT_TAKEN: 'Ese horario ya está ocupado.',
  INVALID_TIME: 'La hora de la cita no es válida.',
  FORBIDDEN: 'El servicio o el profesional ya no existen.',
  OUTSIDE_BUSINESS_HOURS: 'Esa hora queda fuera del horario de la clínica.',
};

/**
 * Ejecuta las propuestas de un borrador. Devuelve el motivo si alguna no se pudo hacer.
 *
 * Se puede repetir sin duplicar nada. Las citas nuevas van primero: si el horario ya se
 * ocupó, un cambio de cita no deja al paciente sin la que tenía.
 */
export async function applyProposedActions(
  prisma: PrismaClient, patient: Patient, draftId: string, actions: ProposedAction[],
): Promise<string | null> {
  const { shopId, phone } = patient;

  for (const [n, a] of actions.entries()) {
    if (a.type !== 'create') continue;
    const startTime = new Date(a.startTime);
    const idempotencyKey = `draft:${draftId}:${n}`;
    const done = await prisma.appointment.findFirst({ where: { shopId, idempotencyKey }, select: { id: true } });
    if (done) continue;
    if (startTime <= new Date()) return 'Esa hora ya pasó.';
    const booking = await createBooking(prisma, { shopId }, {
      professionalId: a.professionalId, serviceId: a.serviceId,
      clientName: a.clientName, clientPhone: phone, startTime, source: 'whatsapp', idempotencyKey, keepClientName: a.forSomeoneElse,
    });
    if (!booking.ok) return BOOKING_FAILURE[booking.code];
    if (!booking.reused) {
      await prisma.client.updateMany({ where: { shopId, phoneNumber: phone }, data: { visitCount: { increment: 1 } } });
    }
  }

  for (const a of actions) {
    if (a.type === 'cancel' && !(await cancelPatientAppointment(prisma, patient, a.appointmentId))) {
      return 'La cita que había que cancelar ya no existe.';
    }
    if (a.type === 'advance') await setAdvanceOptIn(prisma, shopId, a.appointmentId, a.optIn);
  }
  return null;
}
