/**
 * Huecos libres para la página pública de reservas y el widget.
 *
 * Aplica las mismas reglas que `lib/whatsapp/slot-optimizer.ts` (lo que ofrece el
 * asistente) y que `isWithinBusinessHours` (lo que acepta `createBooking`):
 *
 *   - El horario de la sede ese día (`ShopAvailability`) se interseca con el turno del
 *     profesional (`Availability`). Sin turno propio, el profesional hereda el de la sede.
 *   - Cada hueco ocupa duración + buffer del servicio, en pasos de 15 minutos (la demo guiada, de 60).
 *   - No se ofrece lo que se solapa con citas no canceladas ni con bloqueos.
 *
 * La diferencia está en el coste: el optimizador hace cinco consultas por profesional y
 * día, y un calendario mensual necesita 42 días de golpe. Aquí se carga el rango entero
 * con cinco consultas en total y se calcula en memoria. `createBooking` vuelve a
 * comprobarlo todo al reservar, así que una carrera entre ver y reservar acaba en un
 * «ese hueco se acaba de ocupar», nunca en una cita solapada.
 *
 * Orden cronológico, no por puntuación: quien elige en un calendario busca una hora.
 */

import type { PrismaClient } from '@prisma/client';
import { slotStepMinutes } from './online';
import { offerStep } from '@/lib/pms/grid';
import { weekdayOf, zonedTimeToInstant, zonedDate } from '@/lib/time/zoned';

export interface Window { startTime: string; endTime: string }
export interface Interval { start: Date; end: Date }

export interface DaySlotsInput {
  /** Día local de la clínica, YYYY-MM-DD. */
  date: string;
  timeZone: string;
  shopHours: Window | null;
  /** Turno del profesional ese día; `null` = hereda el de la sede. */
  proHours: Window | null;
  durationMinutes: number;
  bufferMinutes: number;
  occupied: Interval[];
  now: Date;
  minNoticeMinutes: number;
  /** Minutos entre horas de inicio. */
  stepMinutes?: number;
}

function toMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) return null;
  return h * 60 + min;
}

export const hhmm = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Horas de inicio libres (HH:mm, hora de la clínica) de un profesional en un día. */
export function computeDaySlots(input: DaySlotsInput): string[] {
  const { shopHours, date, timeZone } = input;
  if (!shopHours) return [];
  const proHours = input.proHours ?? shopHours;

  const sOpen = toMinutes(shopHours.startTime);
  const sClose = toMinutes(shopHours.endTime);
  const pOpen = toMinutes(proHours.startTime);
  const pClose = toMinutes(proHours.endTime);
  if (sOpen === null || sClose === null || pOpen === null || pClose === null) return [];

  const open = Math.max(sOpen, pOpen);
  const close = Math.min(sClose, pClose);
  const total = input.durationMinutes + Math.max(0, input.bufferMinutes);
  if (!(input.durationMinutes > 0)) return [];

  const earliest = input.now.getTime() + Math.max(0, input.minNoticeMinutes) * 60_000;
  const out: string[] = [];

  const step = input.stepMinutes ?? slotStepMinutes(null);
  for (let min = open; min + total <= close; min += step) {
    const start = zonedTimeToInstant(date, min, timeZone).getTime();
    if (start <= earliest) continue;
    const end = start + total * 60_000;
    const clash = input.occupied.some((b) => start < b.end.getTime() && b.start.getTime() < end);
    if (!clash) out.push(hhmm(min));
  }
  return out;
}

/** Días locales consecutivos desde `from` (YYYY-MM-DD). */
export function dayRange(from: string, days: number): string[] {
  const base = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => new Date(base + i * 86_400_000).toISOString().slice(0, 10));
}

export interface SlotOption {
  /** HH:mm en hora de la clínica. */
  time: string;
  /** Profesionales libres a esa hora, en el orden en que se probarán. */
  professionalIds: string[];
}

export interface RangeArgs {
  shopId: string;
  timeZone: string;
  serviceId: string;
  /** Uno concreto, o todos los de la clínica. */
  professionalIds: string[];
  from: string;
  days: number;
  now: Date;
  minNoticeMinutes: number;
  horizonDays: number;
}

/**
 * Huecos por día en un rango. Un día sin huecos aparece con lista vacía; los días antes
 * de hoy o más allá del horizonte, también.
 */
export async function loadRangeAvailability(
  db: PrismaClient,
  args: RangeArgs,
): Promise<Record<string, SlotOption[]>> {
  const dates = dayRange(args.from, args.days);
  const result: Record<string, SlotOption[]> = Object.fromEntries(dates.map((d) => [d, []]));
  if (!dates.length || !args.professionalIds.length) return result;

  const today = zonedDate(args.now, args.timeZone);
  const last = dayRange(today, Math.max(1, args.horizonDays) + 1).at(-1)!;
  const bookable = dates.filter((d) => d >= today && d <= last);
  if (!bookable.length) return result;

  const rangeStart = zonedTimeToInstant(bookable[0], 0, args.timeZone);
  const rangeEnd = zonedTimeToInstant(bookable.at(-1)!, 24 * 60, args.timeZone);

  const [service, shopHours, proHours, appointments, blocks, pmsPros] = await Promise.all([
    db.service.findFirst({
      where: { id: args.serviceId, shopId: args.shopId, isActive: true, isBookable: true },
      select: { duration: true, bufferTime: true, shop: { select: { bookingSlug: true } } },
    }),
    db.shopAvailability.findMany({ where: { shopId: args.shopId }, select: { dayOfWeek: true, startTime: true, endTime: true } }),
    db.availability.findMany({
      where: { professionalId: { in: args.professionalIds } },
      select: { professionalId: true, dayOfWeek: true, startTime: true, endTime: true },
    }),
    db.appointment.findMany({
      where: {
        shopId: args.shopId,
        professionalId: { in: args.professionalIds },
        startTime: { lt: rangeEnd },
        endTime: { gt: rangeStart },
        status: { notIn: ['CANCELLED'] },
      },
      select: { professionalId: true, startTime: true, endTime: true },
    }),
    db.timeBlock.findMany({
      where: { professionalId: { in: args.professionalIds }, startTime: { lt: rangeEnd }, endTime: { gt: rangeStart } },
      select: { professionalId: true, startTime: true, endTime: true },
    }),
    db.pmsProfessional.findMany({
      where: { professionalId: { in: args.professionalIds }, connection: { status: 'active' } },
      select: { professionalId: true, intervalMinutes: true },
    }),
  ]);
  if (!service) return result;
  const pmsStep = new Map(pmsPros.map((p) => [p.professionalId, offerStep(p.intervalMinutes)]));

  // Una fila por día, como `findFirst` en el optimizador: la primera que aparece.
  const shopByDay = new Map<number, Window>();
  for (const h of shopHours) if (!shopByDay.has(h.dayOfWeek)) shopByDay.set(h.dayOfWeek, h);
  const proByDay = new Map<string, Window>();
  for (const a of proHours) {
    const k = `${a.professionalId}:${a.dayOfWeek}`;
    if (!proByDay.has(k)) proByDay.set(k, a);
  }
  const busy = new Map<string, Interval[]>();
  for (const b of [...appointments, ...blocks]) {
    const list = busy.get(b.professionalId) ?? [];
    list.push({ start: b.startTime, end: b.endTime });
    busy.set(b.professionalId, list);
  }

  // Citas por profesional y día local, calculado una vez (antes se recalculaba en cada
  // comparación del `sort`, con una conversión de zona por cita: E2E-H2).
  const loadByProDay = new Map<string, number>();
  for (const [proId, list] of busy) {
    for (const b of list) {
      const k = `${proId}:${zonedDate(b.start, args.timeZone)}`;
      loadByProDay.set(k, (loadByProDay.get(k) ?? 0) + 1);
    }
  }

  for (const date of bookable) {
    const dow = weekdayOf(date);
    const byTime = new Map<string, string[]>();
    for (const proId of args.professionalIds) {
      const times = computeDaySlots({
        date,
        timeZone: args.timeZone,
        shopHours: shopByDay.get(dow) ?? null,
        proHours: proByDay.get(`${proId}:${dow}`) ?? null,
        durationMinutes: service.duration,
        bufferMinutes: service.bufferTime ?? 0,
        occupied: busy.get(proId) ?? [],
        now: args.now,
        minNoticeMinutes: args.minNoticeMinutes,
        stepMinutes: pmsStep.get(proId) ?? slotStepMinutes(service.shop?.bookingSlug),
      });
      for (const t of times) {
        const list = byTime.get(t) ?? [];
        list.push(proId);
        byTime.set(t, list);
      }
    }
    // Con «cualquiera», primero quien tiene menos citas ese día: reparte la carga.
    const load = (proId: string) => loadByProDay.get(`${proId}:${date}`) ?? 0;
    result[date] = [...byTime.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([time, ids]) => ({ time, professionalIds: ids.sort((x, y) => load(x) - load(y)) }));
  }
  return result;
}
