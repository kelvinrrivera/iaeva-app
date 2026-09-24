/**
 * T24 / LOC-01 — Formato de moneda por mercado (DEF-021).
 *
 * `system-prompt.ts` y `tools.ts` escribían el precio como `RD$${s.price}` —el símbolo
 * del peso dominicano **fijo en el código**, en cuatro sitios—. `Shop.currency` existe y
 * tiene valor por defecto `DOP`, pero nadie lo leía.
 *
 * Consecuencia: una clínica en México con precios en MXN veía «RD$800» en el selector de
 * servicios y en el mensaje de confirmación. El paciente lee una moneda que no es la suya
 * en el momento de confirmar una cita de pago.
 *
 * Lo que fija este contrato:
 *
 *  - el símbolo sale de la moneda de la clínica, no del código;
 *  - **los exponentes de moneda se respetan**: CLP y PYG no usan decimales, así que
 *    mostrar «CLP 15.000,50» sería inventar céntimos que no existen. El plan avisa de esto
 *    en 01-ESPECIFICACION §6 y vuelve a aparecer en DEF-002;
 *  - una moneda desconocida **no se adivina**: se muestra el código ISO, que es correcto
 *    aunque menos bonito.
 */

import { describe, it, expect } from 'vitest';
import {
  formatMoney,
  currencyDecimals,
  toMinorUnits,
  fromMinorUnits,
  formatMinorUnits,
  minorUnitFactor,
} from '@/lib/localization/money';

describe('símbolo por moneda, no fijo en el código', () => {
  it('formatea pesos dominicanos', () => {
    expect(formatMoney(800, 'DOP')).toContain('800');
    expect(formatMoney(800, 'DOP')).toMatch(/RD\$|DOP/);
  });

  it('formatea pesos mexicanos sin usar el símbolo dominicano', () => {
    const out = formatMoney(800, 'MXN');
    expect(out).not.toContain('RD$');
    expect(out).toContain('800');
  });

  it('formatea euros', () => {
    const out = formatMoney(45, 'EUR');
    expect(out).not.toContain('RD$');
    expect(out).toMatch(/€|EUR/);
  });

  it('formatea dólares', () => {
    expect(formatMoney(19, 'USD')).not.toContain('RD$');
  });
});

describe('exponentes de moneda', () => {
  it('CLP no tiene decimales', () => {
    // Mostrar «15.000,50 CLP» inventaría céntimos que no existen en esa moneda.
    expect(currencyDecimals('CLP')).toBe(0);
    expect(formatMoney(15000, 'CLP')).not.toMatch(/[.,]\d{2}\b/);
  });

  it('PYG tampoco', () => {
    expect(currencyDecimals('PYG')).toBe(0);
  });

  it('JPY tampoco', () => {
    expect(currencyDecimals('JPY')).toBe(0);
  });

  it('las monedas habituales del alcance sí tienen dos decimales', () => {
    for (const c of ['DOP', 'MXN', 'EUR', 'USD', 'COP', 'ARS']) {
      expect(currencyDecimals(c)).toBe(2);
    }
  });
});

describe('moneda desconocida: no se adivina', () => {
  it('muestra el código ISO en vez de inventar un símbolo', () => {
    const out = formatMoney(100, 'XYZ');
    expect(out).toContain('100');
    expect(out).toContain('XYZ');
    expect(out).not.toContain('RD$');
  });

  it('sin moneda, tampoco asume la dominicana', () => {
    const out = formatMoney(100, undefined);
    expect(out).not.toContain('RD$');
    expect(out).toContain('100');
  });
});

describe('robustez', () => {
  it('tolera cero y valores negativos sin romperse', () => {
    expect(formatMoney(0, 'DOP')).toContain('0');
    expect(() => formatMoney(-50, 'DOP')).not.toThrow();
  });

  it('no produce "NaN" ante una entrada inválida', () => {
    expect(formatMoney(Number.NaN, 'DOP')).not.toContain('NaN');
    expect(formatMoney(undefined as never, 'DOP')).not.toContain('NaN');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// DEF-002 — Unidades menores
// ─────────────────────────────────────────────────────────────────────────────

describe('DEF-002 — conversión a unidades menores', () => {
  it('convierte un precio con céntimos', () => {
    expect(toMinorUnits(19.99, 'DOP')).toBe(1999);
  });

  it('el redondeo no hereda el error binario', () => {
    // `Math.round(1.005 * 100)` da 100 porque `1.005 * 100` es 100.49999999999999.
    // Ésta es la razón de que la conversión pase por texto decimal.
    expect(toMinorUnits(1.005, 'DOP')).toBe(101);
    expect(Math.round(1.005 * 100)).toBe(100); // el método ingenuo, para contraste
  });

  it('0.1 + 0.2 no arrastra error al convertir', () => {
    expect(toMinorUnits(0.1 + 0.2, 'DOP')).toBe(30);
  });

  it('las monedas sin fracción no multiplican', () => {
    // 1500 pesos chilenos son 1500, no 150000.
    expect(toMinorUnits(1500, 'CLP')).toBe(1500);
    expect(toMinorUnits(50000, 'PYG')).toBe(50000);
  });

  it('una entrada inválida devuelve null, no cero', () => {
    // Convertir NaN en 0 silenciaría un error de datos justo donde más caro sale.
    expect(toMinorUnits(NaN, 'DOP')).toBeNull();
    expect(toMinorUnits(Infinity, 'DOP')).toBeNull();
    expect(toMinorUnits(null, 'DOP')).toBeNull();
    expect(toMinorUnits(undefined, 'DOP')).toBeNull();
  });

  it('ida y vuelta conserva el valor', () => {
    for (const v of [0, 1, 19.99, 600, 5000, 0.01, 1234.56]) {
      expect(fromMinorUnits(toMinorUnits(v, 'DOP'), 'DOP')).toBeCloseTo(v, 2);
    }
  });

  it('formatea directamente desde unidades menores', () => {
    // La interfaz no debe acordarse de dividir en cada pantalla.
    expect(formatMinorUnits(199900, 'DOP')).toBe(formatMoney(1999, 'DOP'));
  });

  it('un importe absurdamente grande devuelve null en vez de perder precisión', () => {
    expect(toMinorUnits(Number.MAX_SAFE_INTEGER, 'DOP')).toBeNull();
  });

  it('el factor depende de la moneda', () => {
    expect(minorUnitFactor('DOP')).toBe(100);
    expect(minorUnitFactor('CLP')).toBe(1);
  });
});
