/**
 * Formato de la página de reservas. Sin dependencias de servidor: lo usa el navegador.
 *
 * Las fechas viajan como texto (YYYY-MM-DD y HH:mm en hora de la clínica) y se formatean
 * sin pasar por la zona del navegador: un paciente en Madrid que reserva en Santo Domingo
 * tiene que ver la hora de la clínica, que es a la que tiene que ir.
 */

import { formatMinorUnits } from '@/lib/localization/money';

/** «9:30 a. m.» o «09:30», según el país. */
export function timeLabel(hhmm: string, hour12: boolean): string {
  const [h, m] = hhmm.split(':').map(Number);
  if (!hour12) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  const suffix = h < 12 ? 'a. m.' : 'p. m.';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** Fecha civil como instante UTC a mediodía: así ningún huso la cambia de día al formatear. */
function civil(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
}

/** «martes, 16 de diciembre». */
export function dateLabel(date: string, locale: string, withYear = false): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long', day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC',
  }).format(civil(date));
}

/** «diciembre de 2026». */
export function monthLabel(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(civil(`${month}-01`));
}

/** Iniciales de los días, empezando en lunes. */
export function weekdayInitials(locale: string): string[] {
  // 2024-01-01 fue lunes.
  return Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(civil(`2024-01-0${i + 1}`)).replace('.', ''),
  );
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Celdas del mes: `null` para los huecos antes del día 1 (semana de lunes a domingo). */
export function monthGrid(month: string): (string | null)[] {
  const first = civil(`${month}-01`).getUTCDay(); // 0 = domingo
  const lead = (first + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= daysInMonth(month); d++) cells.push(`${month}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

export type DayPart = 'Mañana' | 'Tarde' | 'Noche';

export function dayPart(hhmm: string): DayPart {
  const h = Number(hhmm.slice(0, 2));
  return h < 12 ? 'Mañana' : h < 19 ? 'Tarde' : 'Noche';
}

export function groupByDayPart(times: string[]): { part: DayPart; times: string[] }[] {
  const order: DayPart[] = ['Mañana', 'Tarde', 'Noche'];
  return order
    .map((part) => ({ part, times: times.filter((t) => dayPart(t) === part) }))
    .filter((g) => g.times.length > 0);
}

export function durationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Precio del servicio con el formato de su moneda. `null` si la clínica no lo publica (0). */
export function priceLabel(minor: number, currency: string): string | null {
  if (!minor) return null;
  return formatMinorUnits(minor, currency);
}

/** «+1 809 555 0100» a partir del wa_id, sin pretender saber el formato local de cada país. */
export function phoneDisplay(waId: string): string {
  return `+${waId}`;
}

/** Texto blanco o tinta sobre el color de la clínica, el que se lea mejor (WCAG). */
export function onAccent(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  // Contraste con blanco (1.05/(L+.05)) frente a contraste con tinta #0F172A (L≈0.0103).
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.0603 ? '#FFFFFF' : '#0F172A';
}

/** «20261216T133000Z» */
function icsStamp(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export interface CalendarEvent {
  title: string;
  start: string;
  end: string;
  location?: string | null;
  details?: string;
}

export function googleCalendarUrl(e: CalendarEvent): string {
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: e.title,
    dates: `${icsStamp(e.start)}/${icsStamp(e.end)}`,
    ...(e.details ? { details: e.details } : {}),
    ...(e.location ? { location: e.location } : {}),
  });
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}

const icsEscape = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

export function icsFile(e: CalendarEvent & { uid: string }): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//IAEVA//Reservas//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${e.uid}`,
    `DTSTAMP:${icsStamp(new Date().toISOString())}`,
    `DTSTART:${icsStamp(e.start)}`,
    `DTEND:${icsStamp(e.end)}`,
    `SUMMARY:${icsEscape(e.title)}`,
    ...(e.location ? [`LOCATION:${icsEscape(e.location)}`] : []),
    ...(e.details ? [`DESCRIPTION:${icsEscape(e.details)}`] : []),
    'BEGIN:VALARM',
    'TRIGGER:-PT2H',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(e.title)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

/** Enlace para pedir cita por WhatsApp mientras la reserva online está en pausa. */
export function pausedWhatsAppLink(whatsapp: string | null): string | null {
  const digits = (whatsapp ?? '').replace(/\D/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent('Hola, quiero pedir una cita')}`;
}
