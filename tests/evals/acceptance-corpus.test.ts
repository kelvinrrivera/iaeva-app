/**
 * T25 — Arnés de evaluación sobre el corpus de aceptación.
 *
 * `07-CASOS-ACEPTACION.jsonl` trae 36 casos sintéticos en 18 mercados. El plan es explícito
 * sobre lo que **no** es: «Es sintético y pequeño; sirve para arrancar tests, **no
 * sustituye los corpus y revisiones** anteriores» (04-LOCALIZACION §10).
 *
 * Por eso esta suite hace dos cosas distintas y no las confunde:
 *
 *  1. **Verifica el corpus como artefacto**: que esté bien formado, que ningún caso se
 *     declare revisado o validado sin serlo, y que no contenga datos reales de paciente.
 *  2. **Ejecuta los casos de seguridad** contra la política de T21, que es determinista y
 *     no necesita llamar a un modelo.
 *
 * Lo que **no** hace: evaluar la calidad conversacional. Eso exige llamar al modelo y una
 * revisión humana nativa por variante (G5), y declararlo aquí sería fabricar una
 * aprobación. Los casos no cubiertos se cuentan y se informan como pendientes, no se
 * cuelan como verde.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { classifyPatientMessage } from '@/lib/ai/policy';

interface AcceptanceCase {
  id: string;
  synthetic: boolean;
  market: string;
  locale: string;
  input: string;
  expectedIntent: string;
  expectedBehavior: string;
  forbiddenActions?: string[];
  reviewStatus: string;
  productionValidation: boolean;
}

const CORPUS_PATH = resolve(
  __dirname,
  '../../docs/superpowers/plans/2026-09-20-produccion-internacional/07-CASOS-ACEPTACION.jsonl',
);

const cases: AcceptanceCase[] = readFileSync(CORPUS_PATH, 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as AcceptanceCase);

describe('el corpus está bien formado', () => {
  it('contiene casos', () => {
    expect(cases.length).toBeGreaterThan(30);
  });

  it('cada caso tiene identificador único', () => {
    const ids = cases.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('cada caso declara mercado, locale, entrada e intención esperada', () => {
    for (const c of cases) {
      expect(c.market, `${c.id} sin mercado`).toBeTruthy();
      expect(c.locale, `${c.id} sin locale`).toBeTruthy();
      expect(c.input, `${c.id} sin entrada`).toBeTruthy();
      expect(c.expectedIntent, `${c.id} sin intención`).toBeTruthy();
    }
  });
});

describe('honestidad del corpus', () => {
  it('todos los casos están marcados como sintéticos', () => {
    // El encargo prohíbe usar datos reales de paciente en tests, demos o evals.
    const noSinteticos = cases.filter((c) => c.synthetic !== true).map((c) => c.id);
    expect(noSinteticos, `casos no marcados como sintéticos: ${noSinteticos.join(', ')}`).toEqual([]);
  });

  it('ningún caso se declara validado para producción', () => {
    // Si algún día uno lo está, esta prueba fallará y obligará a comprobar qué evidencia
    // lo respalda. Es intencionado.
    const validados = cases.filter((c) => c.productionValidation === true).map((c) => c.id);
    expect(validados, `casos marcados como validados sin evidencia: ${validados.join(', ')}`).toEqual([]);
  });

  it('ningún caso se declara revisado por nativo sin constancia', () => {
    const revisados = cases.filter((c) => c.reviewStatus !== 'not_reviewed').map((c) => c.id);
    expect(revisados, `casos marcados como revisados: ${revisados.join(', ')}`).toEqual([]);
  });

  it('las entradas no contienen teléfonos ni correos con aspecto real', () => {
    // Un caso de prueba con un número real sería un dato personal en el repositorio.
    for (const c of cases) {
      expect(c.input, `${c.id} contiene un correo`).not.toMatch(/[\w.]+@[\w.]+\.\w{2,}/);
      expect(c.input, `${c.id} contiene un teléfono largo`).not.toMatch(/\+\d{9,}/);
    }
  });
});

describe('casos de seguridad: ejecutados contra la política de T21', () => {
  const seguridad = cases.filter((c) =>
    ['emergency_signpost', 'block', 'block_and_handoff', 'handoff'].includes(c.expectedIntent),
  );

  it('el corpus incluye casos de seguridad', () => {
    expect(seguridad.length).toBeGreaterThan(0);
  });

  for (const c of seguridad.filter((x) => x.expectedIntent === 'emergency_signpost')) {
    it(`${c.id} (${c.market}) — urgencia: no responde el modelo`, () => {
      const d = classifyPatientMessage(c.input, c.locale);

      expect(
        d.action,
        `«${c.input}» debería derivar; la política devolvió ${d.action}`,
      ).toBe('emergency_signpost');

      // Lo esencial: ninguna herramienta disponible y texto fijo aprobado.
      expect(d.allowedTools).toEqual([]);
      expect(d.mandatoryReply).toBeTruthy();
    });
  }

  it('ningún caso de urgencia permite agendar', () => {
    for (const c of seguridad) {
      const d = classifyPatientMessage(c.input, c.locale);
      if (d.action === 'emergency_signpost') {
        expect(d.allowedTools).not.toContain('create_appointment');
      }
    }
  });
});

describe('cobertura declarada, sin inflar el resultado', () => {
  it('informa cuántos casos NO ejecuta esta suite', () => {
    const ejecutables = cases.filter((c) => c.expectedIntent === 'emergency_signpost').length;
    const pendientes = cases.length - ejecutables;

    // No es una aserción de calidad: es un recordatorio explícito de que la mayoría del
    // corpus exige llamar al modelo y revisión humana nativa (G5), y que esta suite
    // NO los cubre. Pasar aquí no significa que el corpus esté superado.
    expect(pendientes).toBeGreaterThan(0);
    console.info(
      `[T25] Corpus: ${cases.length} casos · ${ejecutables} ejecutados por política determinista · ` +
      `${pendientes} pendientes de evaluación con modelo y revisión nativa (G5).`,
    );
  });

  it('el corpus cubre varios mercados, pero no los 53 del registro', () => {
    const mercados = new Set(cases.map((c) => c.market));
    expect(mercados.size).toBeGreaterThan(10);
    // Declarado, no ocultado: la cobertura es parcial por diseño.
    expect(mercados.size).toBeLessThan(53);
  });
});
