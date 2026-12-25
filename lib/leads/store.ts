/** Guarda los leads de la demo guiada. Un lead por teléfono: volver a reservar lo actualiza. */
import type { PrismaClient } from '@prisma/client';
import { phoneCountry } from '@/lib/phone';
import { LEADS_TIME_ZONE, missingLeadData, stageAfterBooking, type ClinicDetails } from './demo-lead';

export interface LeadInput {
  phone: string;
  contactName?: string;
  /** Lo que se sabe de la clínica: solo se escribe lo que viene. */
  details?: Partial<ClinicDetails>;
  message?: string;
  source?: string;
  booking?: { appointmentId: string; startsAt: Date };
}

const when = (d: Date) =>
  new Intl.DateTimeFormat('es-ES', { timeZone: LEADS_TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(d);

const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002';

export async function saveDemoLead(db: PrismaClient, input: LeadInput): Promise<string> {
  const phone = input.phone.replace(/\D/g, '');
  // Lo que no se sabe no borra lo que ya estaba.
  const known = Object.fromEntries(Object.entries(input.details ?? {}).filter(([, v]) => v !== undefined)) as Partial<ClinicDetails>;
  const data = {
    ...known,
    ...(input.contactName ? { contactName: input.contactName } : {}),
    ...(input.message ? { message: input.message } : {}),
    ...(input.booking ? { appointmentId: input.booking.appointmentId } : {}),
  };

  for (let attempt = 0; ; attempt++) {
    const current = await db.demoLead.findUnique({ where: { phone }, select: { id: true, stage: true, appointmentId: true } });
    // Se llama dos veces por reserva web (servicio de citas y datos del formulario): la
    // reserva se apunta en el historial una sola vez.
    const isNewBooking = !!input.booking && current?.appointmentId !== input.booking.appointmentId;
    const events = isNewBooking ? { create: { type: 'BOOKED', body: `Demo reservada para el ${when(input.booking!.startsAt)} (hora de Madrid)` } } : undefined;
    const stage = isNewBooking ? stageAfterBooking(current?.stage ?? null) : undefined;
    try {
      const lead = current
        ? await db.demoLead.update({ where: { id: current.id }, data: { ...data, stage, events }, select: { id: true } })
        : await db.demoLead.create({
            data: { country: phoneCountry(`+${phone}`, null), ...data, phone, source: input.source, stage: stage ?? 'CONTACT', events },
            select: { id: true },
          });
      return lead.id;
    } catch (e) {
      // Dos peticiones a la vez con el mismo teléfono: la segunda actualiza.
      if (attempt === 0 && !current && isUniqueViolation(e)) continue;
      throw e;
    }
  }
}

/** Datos obligatorios que aún faltan de quien escribe con ese teléfono. */
export async function missingForPhone(db: PrismaClient, phone: string): Promise<string[]> {
  const lead = await db.demoLead.findUnique({ where: { phone: phone.replace(/\D/g, '') } });
  return missingLeadData(lead ?? {
    clinicName: null, locations: null, website: null, noWebsite: false, currentSystem: null, country: phoneCountry(`+${phone.replace(/\D/g, '')}`, null),
  });
}
