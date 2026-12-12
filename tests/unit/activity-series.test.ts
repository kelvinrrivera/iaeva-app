import { describe, it, expect } from 'vitest';
import { buildActivitySeries } from '@/lib/dashboard/activity-series';

describe('buildActivitySeries', () => {
  it('devuelve un día por posición, sin huecos, y cuenta por día local', () => {
    const start = new Date(2026, 11, 6, 0, 0, 0);
    const s = buildActivitySeries(
      start,
      7,
      [new Date(2026, 11, 6, 9), new Date(2026, 11, 6, 17), new Date(2026, 11, 12, 10)],
      [new Date(2026, 11, 8, 23, 59)],
    );
    expect(s).toHaveLength(7);
    expect(s[0]).toEqual({ date: '2026-12-06', appointments: 2, messages: 0 });
    expect(s[2]).toEqual({ date: '2026-12-08', appointments: 0, messages: 1 });
    expect(s[6]).toEqual({ date: '2026-12-12', appointments: 1, messages: 0 });
  });

  it('ignora fechas fuera de la ventana', () => {
    const s = buildActivitySeries(new Date(2026, 11, 6), 7, [new Date(2026, 11, 5, 12), new Date(2026, 11, 13, 1)], []);
    expect(s.every((d) => d.appointments === 0)).toBe(true);
  });
});
