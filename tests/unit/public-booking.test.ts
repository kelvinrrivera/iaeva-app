import { describe, expect, it } from 'vitest';
import { computeDaySlots, dayRange } from '@/lib/public-booking/availability';
import { isValidSlug, slugify, isAcceptingBookings } from '@/lib/public-booking/shop';
import { parseBookRequest } from '@/lib/public-booking/book';
import {
  dateLabel, groupByDayPart, googleCalendarUrl, icsFile, monthGrid, onAccent, shiftMonth, timeLabel,
} from '@/components/booking/format';
import { zonedTimeToInstant } from '@/lib/time/zoned';

const TZ = 'America/Santo_Domingo'; // UTC−4, sin horario de verano
const base = {
  date: '2026-12-17',
  timeZone: TZ,
  shopHours: { startTime: '09:00', endTime: '12:00' },
  proHours: null,
  durationMinutes: 30,
  bufferMinutes: 0,
  occupied: [],
  now: new Date('2026-12-16T12:00:00Z'),
  minNoticeMinutes: 60,
};

describe('computeDaySlots', () => {
  it('ofrece huecos cada 15 minutos que caben enteros antes del cierre', () => {
    const slots = computeDaySlots(base);
    expect(slots[0]).toBe('09:00');
    expect(slots.at(-1)).toBe('11:30');
    expect(slots).toHaveLength(11);
  });

  it('sin horario de la sede ese día, no hay huecos', () => {
    expect(computeDaySlots({ ...base, shopHours: null })).toEqual([]);
  });

  it('interseca con el turno del profesional', () => {
    const slots = computeDaySlots({ ...base, proHours: { startTime: '10:00', endTime: '18:00' } });
    expect(slots[0]).toBe('10:00');
    expect(slots.at(-1)).toBe('11:30');
  });

  it('el buffer ocupa agenda', () => {
    const slots = computeDaySlots({ ...base, bufferMinutes: 15 });
    expect(slots.at(-1)).toBe('11:15');
  });

  it('salta lo que se solapa con citas o bloqueos, pero no lo que solo se toca', () => {
    const occupied = [{ start: zonedTimeToInstant('2026-12-17', 10 * 60, TZ), end: zonedTimeToInstant('2026-12-17', 10 * 60 + 30, TZ) }];
    const slots = computeDaySlots({ ...base, occupied });
    expect(slots).not.toContain('09:45');
    expect(slots).not.toContain('10:00');
    expect(slots).not.toContain('10:15');
    expect(slots).toContain('09:30'); // termina justo cuando empieza la cita
    expect(slots).toContain('10:30'); // empieza justo cuando termina
  });

  it('respeta la antelación mínima en la hora de la clínica', () => {
    // 13:00 UTC = 09:00 en Santo Domingo. Con 60 min de antelación, lo primero es 10:15.
    const slots = computeDaySlots({ ...base, date: '2026-12-16', now: new Date('2026-12-16T13:00:00Z') });
    expect(slots[0]).toBe('10:15');
  });

  it('un servicio sin duración no ofrece nada', () => {
    expect(computeDaySlots({ ...base, durationMinutes: 0 })).toEqual([]);
  });
});

describe('dayRange', () => {
  it('cruza meses y años', () => {
    expect(dayRange('2026-12-30', 4)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });
});

describe('direcciones públicas', () => {
  it('convierte nombres con tildes y signos', () => {
    expect(slugify('Clínica Dental Sonrisa, S.R.L.')).toBe('clinica-dental-sonrisa-s-r-l');
    expect(slugify('Ñandú Estética')).toBe('nandu-estetica');
  });

  it('rellena nombres demasiado cortos', () => {
    expect(isValidSlug(slugify('A'))).toBe(true);
  });

  it('rechaza reservadas, mayúsculas y guiones dobles', () => {
    expect(isValidSlug('admin')).toBe(false);
    expect(isValidSlug('Mi-Clinica')).toBe(false);
    expect(isValidSlug('mi--clinica')).toBe(false);
    expect(isValidSlug('-clinica')).toBe(false);
    expect(isValidSlug('clinica-sonrisa')).toBe(true);
  });

  it('no acepta reservas apagada o con la suscripción cancelada', () => {
    expect(isAcceptingBookings({ bookingPageEnabled: false, subscriptionStatus: 'active' })).toBe(false);
    expect(isAcceptingBookings({ bookingPageEnabled: true, subscriptionStatus: 'canceled' })).toBe(false);
    expect(isAcceptingBookings({ bookingPageEnabled: true, subscriptionStatus: 'trialing' })).toBe(true);
    expect(isAcceptingBookings({ bookingPageEnabled: true, subscriptionStatus: null })).toBe(true);
  });
});

describe('parseBookRequest', () => {
  const ok = { serviceId: 's1', professionalId: null, date: '2026-12-17', time: '09:30', name: 'Ana Pérez', phone: '809 555 0100' };

  it('acepta un pedido completo y trata «cualquiera» como null', () => {
    const r = parseBookRequest({ ...ok, professionalId: '' });
    expect('ok' in r).toBe(false);
    expect(r).toMatchObject({ serviceId: 's1', professionalId: null, time: '09:30' });
  });

  it('señala el campo que falla', () => {
    expect(parseBookRequest({ ...ok, time: '9:30' })).toMatchObject({ ok: false, field: 'time' });
    expect(parseBookRequest({ ...ok, date: '17/12/2026' })).toMatchObject({ ok: false, field: 'date' });
    expect(parseBookRequest({ ...ok, name: 'A' })).toMatchObject({ ok: false, field: 'name' });
    expect(parseBookRequest({ ...ok, phone: '' })).toMatchObject({ ok: false, field: 'phone' });
    expect(parseBookRequest(null)).toMatchObject({ ok: false });
  });
});

describe('formato de la página', () => {
  it('horas en 12 o 24 h', () => {
    expect(timeLabel('09:05', true)).toBe('9:05 a. m.');
    expect(timeLabel('12:00', true)).toBe('12:00 p. m.');
    expect(timeLabel('00:30', true)).toBe('12:30 a. m.');
    expect(timeLabel('15:45', false)).toBe('15:45');
  });

  it('la fecha no cambia de día por el huso del navegador', () => {
    expect(dateLabel('2026-12-17', 'es-ES')).toBe('jueves, 17 de diciembre');
  });

  it('el mes empieza en lunes y completa semanas', () => {
    const cells = monthGrid('2026-12'); // 1 de diciembre de 2026 es martes
    expect(cells[0]).toBeNull();
    expect(cells[1]).toBe('2026-12-01');
    expect(cells.length % 7).toBe(0);
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });

  it('agrupa por mañana, tarde y noche', () => {
    expect(groupByDayPart(['09:00', '13:00', '19:30']).map((g) => g.part)).toEqual(['Mañana', 'Tarde', 'Noche']);
  });

  it('elige texto legible sobre el color de la clínica', () => {
    expect(onAccent('#0369A1')).toBe('#FFFFFF');
    expect(onAccent('#FACC15')).toBe('#0F172A');
  });

  it('genera eventos de calendario en UTC', () => {
    const e = { title: 'Limpieza, en Sonrisa', start: '2026-12-17T09:30:00-04:00', end: '2026-12-17T10:00:00-04:00', location: 'Av. Lincoln 1' };
    expect(googleCalendarUrl(e)).toContain('dates=20261217T133000Z%2F20261217T140000Z');
    const ics = icsFile({ ...e, uid: 'x@iaeva.com' });
    expect(ics).toContain('DTSTART:20261217T133000Z');
    expect(ics).toContain('SUMMARY:Limpieza\\, en Sonrisa');
  });
});
