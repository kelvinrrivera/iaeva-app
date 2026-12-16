/**
 * Lo que IAEVA ha conseguido para la clínica en un periodo.
 *
 * Es la cifra que justifica la suscripción, así que se cuenta solo lo que IAEVA hizo y
 * se puede comprobar en la agenda:
 *
 *  - Citas agendadas por el asistente de WhatsApp (`source = 'whatsapp'`) o por la página
 *    de reservas (`source = 'web'`), no canceladas. El valor es el precio de catálogo del
 *    servicio: es lo que vale la cita, no lo cobrado.
 *  - De esas, las que se hicieron con la clínica cerrada: sin IAEVA nadie las habría
 *    atendido en ese momento.
 *  - Horarios cancelados que el llenado de huecos volvió a ocupar.
 */

import { zonedWeekdayHour } from '@/lib/gapfill/demand';

type Db = {
  appointment: { findMany(args: unknown): Promise<Array<{ createdAt: Date; source: string | null; service: { priceMinor: number } | null }>> };
  shopAvailability: { findMany(args: unknown): Promise<Array<{ dayOfWeek: number; startTime: string; endTime: string }>> };
  slotRelease: { findMany(args: unknown): Promise<Array<{ filledVia: string | null; valueMinor: number | null }>> };
};

export interface ValueReport {
  from: string;
  to: string;
  bookings: number;
  bookingsValueMinor: number;
  whatsappBookings: number;
  webBookings: number;
  afterHoursBookings: number;
  slotsRefilled: number;
  advanced: number;
  refilledValueMinor: number;
}

type Hours = Array<{ dayOfWeek: number; startTime: string; endTime: string }>;

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
};

/** ¿Ese instante cae fuera del horario de apertura de la clínica? Pura. */
export function isOutsideHours(at: Date, hours: Hours, timeZone: string): boolean {
  const { weekday } = zonedWeekdayHour(at, timeZone);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const minute = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24 * 60 + Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  const today = hours.filter((h) => h.dayOfWeek === weekday);
  return !today.some((h) => minute >= toMin(h.startTime) && minute < toMin(h.endTime));
}

export async function computeValueReport(
  db: Db,
  args: { shopId: string; timeZone: string; from: Date; to: Date },
): Promise<ValueReport> {
  const [appts, hours, releases] = await Promise.all([
    db.appointment.findMany({
      where: {
        shopId: args.shopId,
        source: { in: ['whatsapp', 'web'] },
        status: { not: 'CANCELLED' },
        createdAt: { gte: args.from, lt: args.to },
      },
      select: { createdAt: true, source: true, service: { select: { priceMinor: true } } },
    }),
    db.shopAvailability.findMany({ where: { shopId: args.shopId }, select: { dayOfWeek: true, startTime: true, endTime: true } }),
    db.slotRelease.findMany({
      where: { shopId: args.shopId, status: 'filled', filledVia: { in: ['advance', 'waitlist'] }, closedAt: { gte: args.from, lt: args.to } },
      select: { filledVia: true, valueMinor: true },
    }),
  ]);

  return {
    from: args.from.toISOString(),
    to: args.to.toISOString(),
    bookings: appts.length,
    bookingsValueMinor: appts.reduce((s, a) => s + (a.service?.priceMinor ?? 0), 0),
    whatsappBookings: appts.filter((a) => a.source === 'whatsapp').length,
    webBookings: appts.filter((a) => a.source === 'web').length,
    // Sin horario configurado no se puede saber qué es «cerrado»: no se cuenta nada.
    afterHoursBookings: hours.length ? appts.filter((a) => isOutsideHours(a.createdAt, hours, args.timeZone)).length : 0,
    slotsRefilled: releases.length,
    advanced: releases.filter((r) => r.filledVia === 'advance').length,
    // Solo la lista de espera trae una cita nueva; un adelanto mueve una que ya existía.
    refilledValueMinor: releases.filter((r) => r.filledVia === 'waitlist').reduce((s, r) => s + (r.valueMinor ?? 0), 0),
  };
}
