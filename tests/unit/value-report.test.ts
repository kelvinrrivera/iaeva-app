import { describe, expect, it } from 'vitest';
import { isOutsideHours } from '@/lib/reports/value';
import { toWall, wallToInstant } from '@/components/calendar/wall-time';
import { buildActivitySeries } from '@/lib/dashboard/activity-series';

const TZ = 'America/Santo_Domingo'; // UTC−4
const hours = [{ dayOfWeek: 4, startTime: '09:00', endTime: '18:00' }]; // jueves

describe('isOutsideHours', () => {
  it('dentro del horario de la clínica', () => {
    expect(isOutsideHours(new Date('2026-12-17T14:00:00Z'), hours, TZ)).toBe(false); // jue 10:00
  });
  it('fuera: de noche, en la hora de cierre o en un día sin horario', () => {
    expect(isOutsideHours(new Date('2026-12-18T02:00:00Z'), hours, TZ)).toBe(true); // jue 22:00
    expect(isOutsideHours(new Date('2026-12-17T22:00:00Z'), hours, TZ)).toBe(true); // jue 18:00
    expect(isOutsideHours(new Date('2026-12-18T14:00:00Z'), hours, TZ)).toBe(true); // vie 10:00
  });
});

describe('hora de pared de la agenda', () => {
  it('ida y vuelta conserva el instante', () => {
    const at = new Date('2026-12-17T14:30:00Z');
    expect(wallToInstant(toWall(at, TZ), TZ).toISOString()).toBe(at.toISOString());
    expect(wallToInstant(toWall(at, 'Europe/Madrid'), 'Europe/Madrid').toISOString()).toBe(at.toISOString());
  });
  it('las cifras locales son las del reloj de la clínica', () => {
    const w = toWall(new Date('2026-12-17T14:30:00Z'), TZ);
    expect([w.getDate(), w.getHours(), w.getMinutes()]).toEqual([17, 10, 30]);
  });
});

describe('serie de actividad en la zona de la clínica', () => {
  it('una cita a las 21:00 de RD cuenta en su día, no en el siguiente', () => {
    const start = new Date('2026-12-11T04:00:00Z'); // medianoche del 11 en RD
    const s = buildActivitySeries(start, 7, [new Date('2026-12-17T01:00:00Z')], [], TZ);
    expect(s.map((d) => d.date)).toEqual(['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']);
    expect(s.find((d) => d.date === '2026-12-16')!.appointments).toBe(1);
  });
});
