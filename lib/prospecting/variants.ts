/**
 * Variantes de mensaje y reparto entre ellas (spec: «el reparto se mueve solo hacia la
 * variante con más pruebas pagadas»). Thompson sampling con 10 % de exploración uniforme.
 */

export type VariantSeed = { key: string; angle: string; subjectTemplate: string };

export const SEED_VARIANTS: readonly VariantSeed[] = [
  { key: 'fuera-de-horario-v1', angle: 'fuera-de-horario', subjectTemplate: '{clinica}: los mensajes que llegan fuera de horario' },
  { key: 'recordatorios-v1', angle: 'recordatorios', subjectTemplate: '{clinica}: menos pacientes que no se presentan' },
  { key: 'lista-de-espera-v1', angle: 'lista-de-espera', subjectTemplate: '{clinica}: cuando un paciente cancela' },
];

export type VariantStats = { id: string; sends: number; trials: number; paid: number };

const EXPLORATION = 0.1;

export function pickVariant(variants: VariantStats[], rand: () => number): string {
  if (variants.length === 0) throw new Error('No hay variantes activas');
  if (rand() < EXPLORATION) return variants[Math.floor(rand() * variants.length) % variants.length].id;
  let best = variants[0].id;
  let bestDraw = -1;
  for (const v of variants) {
    const reward = Math.min(v.sends, v.trials + 3 * v.paid);
    const draw = sampleBeta(1 + reward, 1 + Math.max(0, v.sends - reward), rand);
    if (draw > bestDraw) {
      bestDraw = draw;
      best = v.id;
    }
  }
  return best;
}

function sampleBeta(a: number, b: number, rand: () => number): number {
  const x = sampleGamma(a, rand);
  const y = sampleGamma(b, rand);
  return x / (x + y);
}

/** Marsaglia y Tsang (a ≥ 1, que siempre se cumple aquí). */
function sampleGamma(shape: number, rand: () => number): number {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normal(rand);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rand();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

function normal(rand: () => number): number {
  const u = Math.max(rand(), Number.EPSILON);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}
