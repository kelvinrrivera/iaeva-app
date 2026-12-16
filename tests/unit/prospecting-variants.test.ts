import { describe, expect, it } from 'vitest';
import { pickVariant, SEED_VARIANTS } from '@/lib/prospecting/variants';

function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

describe('SEED_VARIANTS', () => {
  it('tres ángulos del spec', () => {
    expect(SEED_VARIANTS.map((v) => v.angle)).toEqual(['fuera-de-horario', 'recordatorios', 'lista-de-espera']);
  });
});

describe('pickVariant', () => {
  const vs = [
    { id: 'a', sends: 400, trials: 2, paid: 0 },
    { id: 'b', sends: 400, trials: 12, paid: 4 },
    { id: 'c', sends: 400, trials: 3, paid: 0 },
  ];
  it('es determinista con la misma fuente aleatoria', () => {
    expect(pickVariant(vs, seeded(7))).toBe(pickVariant(vs, seeded(7)));
  });
  it('con muchos envíos favorece la variante que trae más pagos', () => {
    const rand = seeded(42);
    const counts: Record<string, number> = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 2000; i++) counts[pickVariant(vs, rand)]++;
    expect(counts.b).toBeGreaterThan(counts.a + counts.c);
    expect(counts.a + counts.c).toBeGreaterThan(0); // sigue explorando
  });
  it('sin variantes lanza', () => {
    expect(() => pickVariant([], Math.random)).toThrow();
  });
});
