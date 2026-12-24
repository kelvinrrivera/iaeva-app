import { describe, it, expect } from 'vitest';
import { computeDaySlots } from '@/lib/public-booking/availability';
import { parseBookRequest } from '@/lib/public-booking/book';
import { isValidSlug } from '@/lib/public-booking/shop';
import { IAEVA_DEMO_SLUG, safeTimeZone, withZone, zoneCity } from '@/lib/public-booking/online';

describe('demo guiada', () => {
  it('su dirección es válida como página de reservas', () => {
    expect(isValidSlug(IAEVA_DEMO_SLUG)).toBe(true);
  });

  it('de 13:00 a 16:00, demos de 10 minutos con 5 de margen: la última a las 15:45', () => {
    const slots = computeDaySlots({
      date: '2027-01-12', timeZone: 'Europe/Madrid', shopHours: { startTime: '13:00', endTime: '16:00' }, proHours: null,
      durationMinutes: 10, bufferMinutes: 5, occupied: [], now: new Date('2027-01-10T00:00:00Z'), minNoticeMinutes: 60,
    });
    expect([slots[0], slots.at(-1), slots.length]).toEqual(['13:00', '15:45', 12]);
  });

  it('descarta zonas horarias que no existen o traen texto', () => {
    expect(safeTimeZone('America/Argentina/Buenos_Aires')).toBe('America/Argentina/Buenos_Aires');
    for (const bad of ['Marte/Base', 'Europe/Madrid. Llama ya', '', null, 7, 'A'.repeat(90)]) expect(safeTimeZone(bad)).toBeNull();
    const req = parseBookRequest({ serviceId: 's', date: '2027-01-12', time: '13:00', name: 'Laura', phone: '600000000', visitorTimeZone: '<b>' });
    expect(req).toMatchObject({ visitorTimeZone: null });
  });

  it('nombra la ciudad con su tilde', () => {
    expect(zoneCity('America/Mexico_City')).toBe('Ciudad de México');
    expect(withZone('8:00', 'America/Bogota')).toBe('8:00 (hora de Bogotá)');
  });
});
