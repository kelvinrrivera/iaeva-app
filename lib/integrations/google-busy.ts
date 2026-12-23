/**
 * Google Calendar → agenda: lo que la clínica apunta en Google ocupa horario aquí.
 *
 * Cada evento ocupado se guarda como `TimeBlock` (`source: 'google'`), que es lo que ya
 * respetan los horarios que ofrece el asistente, la reserva online y `createBooking`. No se
 * crean citas: un evento de Google no tiene servicio ni paciente, y adivinarlos llenaba la
 * agenda de citas falsas.
 *
 * El título del evento NO se guarda: puede llevar el nombre de un paciente, y para no
 * ofrecer un horario basta con saber que está ocupado.
 *
 * Si Google falla, los bloqueos anteriores se conservan: mejor ofrecer de menos que dar una
 * cita encima de otra.
 */
import type { PrismaClient } from '@prisma/client';
import { zonedTimeToInstant } from '@/lib/time/zoned';

/** Hasta dónde se lee. Más allá, la agenda no conoce los eventos de Google. */
export const GOOGLE_BUSY_HORIZON_DAYS = 120;
const SOURCE = 'google';
const BLOCK_NAME = 'Ocupado (Google Calendar)';

export interface GoogleEvent {
  id?: string | null;
  status?: string | null;
  summary?: string | null;
  transparency?: string | null;
  start?: { dateTime?: string | null; date?: string | null } | null;
  end?: { dateTime?: string | null; date?: string | null } | null;
  attendees?: { self?: boolean | null; responseStatus?: string | null }[] | null;
}

export interface GoogleBusyShop {
  id: string;
  timezone: string | null;
  googleCalendarProfessionalId: string | null;
}

export interface ReconcileResult {
  busy: number;
  created: number;
  updated: number;
  removed: number;
  /** Citas canceladas aquí cuyo evento sigue en Google: hay que borrarlo allí. */
  cancelledAppointmentIds: string[];
}

/** Tramo que ocupa un evento, o `null` si no ocupa (cancelado, «disponible», rechazado). */
export function busyInterval(ev: GoogleEvent, timezone: string): { start: Date; end: Date } | null {
  if (!ev.id || ev.status === 'cancelled' || ev.transparency === 'transparent') return null;
  if (ev.attendees?.some((a) => a.self && a.responseStatus === 'declined')) return null;
  const at = (p: GoogleEvent['start']) =>
    p?.dateTime ? new Date(p.dateTime) : p?.date ? zonedTimeToInstant(p.date, 0, timezone) : null;
  const start = at(ev.start);
  const end = at(ev.end);
  if (!start || !end || !(end > start)) return null;
  return { start, end };
}

export async function reconcileGoogleBusy(
  db: PrismaClient,
  shop: GoogleBusyShop,
  events: GoogleEvent[],
  now: Date,
): Promise<ReconcileResult> {
  const tz = shop.timezone || 'America/Santo_Domingo';
  const team = await db.professional.findMany({ where: { shopId: shop.id }, select: { id: true } });
  const owner = team.filter((p) => p.id === shop.googleCalendarProfessionalId);
  const targets = owner.length ? owner : team;

  const linked = new Map(
    (await db.appointment.findMany({
      where: { shopId: shop.id, googleCalendarEventId: { in: events.flatMap((e) => (e.id ? [e.id] : [])) } },
      select: { id: true, googleCalendarEventId: true, status: true, startTime: true, endTime: true },
    })).map((a) => [a.googleCalendarEventId, a]),
  );

  const cancelledAppointmentIds: string[] = [];
  const wanted = new Map<string, { professionalId: string; externalId: string; startTime: Date; endTime: Date }>();
  let busy = 0;
  for (const ev of events) {
    const slot = busyInterval(ev, tz);
    if (!slot || slot.end <= now) continue;
    const own = linked.get(ev.id!);
    if (own?.status === 'CANCELLED') {
      cancelledAppointmentIds.push(own.id);
      continue;
    }
    // Evento de una cita nuestra a su hora: la cita ya ocupa la agenda. Si la movieron en
    // Google, el paciente sigue citado a la hora de aquí, así que se guardan las dos.
    if (own && +own.startTime === +slot.start && +own.endTime === +slot.end) continue;
    busy++;
    const externalId = `gcal:${ev.id}`;
    for (const p of targets) {
      wanted.set(`${p.id}|${externalId}`, { professionalId: p.id, externalId, startTime: slot.start, endTime: slot.end });
    }
  }

  const current = await db.timeBlock.findMany({
    where: { source: SOURCE, professional: { shopId: shop.id } },
    select: { id: true, professionalId: true, externalId: true, startTime: true, endTime: true },
  });
  const stale: string[] = [];
  let updated = 0;
  for (const b of current) {
    const key = `${b.professionalId}|${b.externalId}`;
    const w = wanted.get(key);
    if (!w) { stale.push(b.id); continue; }
    wanted.delete(key);
    if (+w.startTime !== +b.startTime || +w.endTime !== +b.endTime) {
      await db.timeBlock.updateMany({ where: { id: b.id }, data: { startTime: w.startTime, endTime: w.endTime } });
      updated++;
    }
  }
  // Primero lo nuevo y después lo que sobra: en medio nunca queda un horario libre de más.
  const created = wanted.size
    ? (await db.timeBlock.createMany({
        data: [...wanted.values()].map((w) => ({ ...w, name: BLOCK_NAME, type: 'EXTERNAL', source: SOURCE })),
        skipDuplicates: true,
      })).count
    : 0;
  const removed = stale.length ? (await db.timeBlock.deleteMany({ where: { id: { in: stale } } })).count : 0;

  return { busy, created, updated, removed, cancelledAppointmentIds };
}

/** Al desconectar Google o dejar de leerlo, sus bloqueos dejan de tener sentido. */
export async function clearGoogleBusy(db: PrismaClient, shopId: string): Promise<number> {
  return (await db.timeBlock.deleteMany({ where: { source: SOURCE, professional: { shopId } } })).count;
}
