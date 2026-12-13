import { describe, it, expect } from 'vitest';
import { layoutOverlaps, viewRange, visibleHours, shiftAnchor } from '@/lib/calendar/layout';

const at = (h: number, m = 0) => new Date(2026, 11, 14, h, m);
const ev = (id: string, s: [number, number], e: [number, number]) => ({ id, start: at(...s), end: at(...e) });

describe('layoutOverlaps', () => {
  it('citas sin solape ocupan todo el ancho', () => {
    const r = layoutOverlaps([ev('a', [9, 0], [10, 0]), ev('b', [10, 0], [11, 0])]);
    expect(r.map((p) => [p.item.id, p.lane, p.lanes])).toEqual([['a', 0, 1], ['b', 0, 1]]);
  });

  it('dos citas que se solapan se reparten la columna', () => {
    const r = layoutOverlaps([ev('a', [9, 0], [10, 0]), ev('b', [9, 30], [10, 30])]);
    expect(r.map((p) => [p.item.id, p.lane, p.lanes])).toEqual([['a', 0, 2], ['b', 1, 2]]);
  });

  it('reutiliza el carril que queda libre dentro del mismo grupo', () => {
    const r = layoutOverlaps([
      ev('a', [9, 0], [11, 0]),
      ev('b', [9, 0], [9, 30]),
      ev('c', [9, 30], [10, 0]),
    ]);
    const byId = Object.fromEntries(r.map((p) => [p.item.id, p]));
    expect(byId.a.lane).toBe(0);
    expect(byId.b.lane).toBe(1);
    expect(byId.c.lane).toBe(1);
    expect(r.every((p) => p.lanes === 2)).toBe(true);
  });

  it('un grupo nuevo no hereda los carriles del anterior', () => {
    const r = layoutOverlaps([
      ev('a', [9, 0], [10, 0]), ev('b', [9, 0], [10, 0]), ev('c', [12, 0], [13, 0]),
    ]);
    expect(r.find((p) => p.item.id === 'c')).toMatchObject({ lane: 0, lanes: 1 });
  });
});

describe('viewRange', () => {
  const anchor = new Date(2026, 11, 17, 15); // jueves 17 dic 2026

  it('semana de lunes a lunes', () => {
    const { from, to } = viewRange('week', anchor);
    expect(from).toEqual(new Date(2026, 11, 14));
    expect(to).toEqual(new Date(2026, 11, 21));
  });

  it('día', () => {
    expect(viewRange('day', anchor)).toEqual({ from: new Date(2026, 11, 17), to: new Date(2026, 11, 18) });
  });

  it('mes completo en semanas enteras y dentro del límite de 62 días de la API', () => {
    const { from, to } = viewRange('month', anchor);
    expect(from).toEqual(new Date(2026, 10, 30));
    expect(to).toEqual(new Date(2027, 0, 4));
    expect((to.getTime() - from.getTime()) / 86400000).toBeLessThanOrEqual(62);
  });

  it('avanza y retrocede según la vista', () => {
    expect(shiftAnchor('week', anchor, 1)).toEqual(new Date(2026, 11, 24, 15));
    expect(shiftAnchor('month', anchor, -1).getMonth()).toBe(10);
  });
});

describe('visibleHours', () => {
  it('7–21 por defecto y se amplía para no esconder citas', () => {
    expect(visibleHours([])).toEqual([7, 21]);
    expect(visibleHours([ev('a', [6, 30], [7, 15]), ev('b', [21, 0], [21, 30])])).toEqual([6, 22]);
  });
});

import { validateAppointmentQuery } from '@/lib/validations/appointments';

describe('rango de la API de citas', () => {
  const iso = (d: Date) => d.toISOString();
  it('acepta un rango de hasta 62 días', () => {
    expect(validateAppointmentQuery({ from: iso(new Date(2026, 10, 30)), to: iso(new Date(2027, 0, 4)) }).success).toBe(true);
  });
  it('rechaza from sin to, rangos invertidos y de más de 62 días', () => {
    expect(validateAppointmentQuery({ from: iso(new Date(2026, 11, 1)) }).success).toBe(false);
    expect(validateAppointmentQuery({ from: iso(new Date(2026, 11, 2)), to: iso(new Date(2026, 11, 1)) }).success).toBe(false);
    expect(validateAppointmentQuery({ from: iso(new Date(2026, 0, 1)), to: iso(new Date(2026, 5, 1)) }).success).toBe(false);
  });
  it('sin rango sigue funcionando como antes', () => {
    expect(validateAppointmentQuery({}).success).toBe(true);
  });
});
