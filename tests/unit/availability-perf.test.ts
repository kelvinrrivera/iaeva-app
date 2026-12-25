/**
 * E2E-H2 — La disponibilidad pública de 31 días (lo que pide /c/<slug> al abrirse) tardaba
 * ~14 s con 3 profesionales y ~300 citas: `offsetMinutes` creaba un `Intl.DateTimeFormat`
 * por llamada y el reparto «con menos citas» recalculaba la fecha de todas las citas en cada
 * comparación del `sort`.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { offsetMinutes } from '@/lib/time/zoned';
import { loadRangeAvailability } from '@/lib/public-booking/availability';

afterEach(() => vi.restoreAllMocks());

describe('rendimiento de zonas horarias y disponibilidad', () => {
  it('offsetMinutes reutiliza el formateador de cada zona', () => {
    offsetMinutes(new Date('2026-12-20T12:00:00Z'), 'America/Lima'); // calienta la caché
    const spy = vi.spyOn(Intl, 'DateTimeFormat');
    for (let i = 0; i < 200; i++) offsetMinutes(new Date(Date.UTC(2026, 11, 20, i % 24)), 'America/Lima');
    expect(spy.mock.calls.length).toBe(0);
  });

  it('offsetMinutes sigue respetando el cambio de hora', () => {
    expect(offsetMinutes(new Date('2026-07-01T12:00:00Z'), 'Europe/Madrid')).toBe(120);
    expect(offsetMinutes(new Date('2026-01-15T12:00:00Z'), 'Europe/Madrid')).toBe(60);
    expect(offsetMinutes(new Date('2026-12-20T12:00:00Z'), 'America/Mexico_City')).toBe(-360);
  });

  it('31 días con 3 profesionales y 900 citas se calculan en menos de 1,5 s', async () => {
    const pros = ['p1', 'p2', 'p3'];
    const appts: { professionalId: string; startTime: Date; endTime: Date }[] = [];
    for (let i = 0; i < 900; i++) {
      const start = new Date(Date.UTC(2026, 11, 1 + Math.floor(i / 12) % 60, 14 + (i % 4) * 2));
      appts.push({ professionalId: pros[i % 3], startTime: start, endTime: new Date(start.getTime() + 45 * 60000) });
    }
    const db = {
      service: { findFirst: async () => ({ duration: 30, bufferTime: 0 }) },
      shopAvailability: { findMany: async () => [1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: '09:00', endTime: '18:00' })) },
      availability: { findMany: async () => pros.flatMap((p) => [1, 2, 3, 4, 5, 6].map((d) => ({ professionalId: p, dayOfWeek: d, startTime: '09:00', endTime: '18:00' }))) },
      appointment: { findMany: async () => appts },
      timeBlock: { findMany: async () => [] },
      pmsProfessional: { findMany: async () => [] },
    } as any;
    const t0 = performance.now();
    const res = await loadRangeAvailability(db, { shopId: 's', timeZone: 'America/Mexico_City', serviceId: 'x', professionalIds: pros, from: '2026-12-01', days: 31,
      now: new Date('2026-12-01T00:00:00Z'), minNoticeMinutes: 60, horizonDays: 60 });
    const ms = performance.now() - t0;
    expect(Object.keys(res).length).toBe(31);
    expect(res['2026-12-02'].length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(1500);
  });
});
