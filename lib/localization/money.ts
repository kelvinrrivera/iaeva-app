/**
 * Formato de importes por moneda (T24, LOC-01).
 *
 * El defecto que corrige: el símbolo `RD$` estaba **fijo en el código** en cuatro sitios
 * (`system-prompt.ts` ×3, `tools.ts` ×1). `Shop.currency` existía y nadie la leía, así que
 * una clínica mexicana mostraba «RD$800» a sus pacientes en el selector de servicios y en
 * el mensaje de confirmación de la cita.
 *
 * ## Exponentes de moneda
 *
 * No todas las monedas tienen dos decimales. CLP, PYG y JPY no usan fracción, así que
 * mostrar «15.000,50» inventaría céntimos que no existen. El plan lo advierte en
 * 01-ESPECIFICACION §6 —«comprobar exponentes de moneda»— y es el mismo motivo por el que
 * [DEF-002](../../docs/production/DEFECTS.md) (dinero en `Float`) no se puede migrar
 * multiplicando todo por 100.
 *
 * Ante una moneda desconocida **no se adivina** un símbolo: se muestra el código ISO, que
 * es correcto aunque menos elegante. Inventar uno sería peor que quedarse corto.
 */

/** Monedas sin decimales dentro del alcance previsible del producto. */
const ZERO_DECIMAL_CURRENCIES = new Set([
  'CLP', 'PYG', 'JPY', 'KRW', 'VND', 'ISK', 'UGX', 'XAF', 'XOF',
]);

/** Símbolos habituales en los mercados del plan. */
const SYMBOLS: Record<string, string> = {
  DOP: 'RD$',
  MXN: 'MX$',
  COP: 'COL$',
  ARS: 'AR$',
  CLP: 'CLP$',
  PEN: 'S/',
  UYU: '$U',
  BRL: 'R$',
  PYG: '₲',
  BOB: 'Bs',
  CRC: '₡',
  GTQ: 'Q',
  HNL: 'L',
  NIO: 'C$',
  PAB: 'B/.',
  EUR: '€',
  USD: 'US$',
};

/** Locales de presentación por moneda, para separadores correctos. */
const LOCALES: Record<string, string> = {
  DOP: 'es-DO', MXN: 'es-MX', COP: 'es-CO', ARS: 'es-AR', CLP: 'es-CL',
  PEN: 'es-PE', UYU: 'es-UY', BRL: 'pt-BR', PYG: 'es-PY', BOB: 'es-BO',
  CRC: 'es-CR', GTQ: 'es-GT', HNL: 'es-HN', NIO: 'es-NI', PAB: 'es-PA',
  EUR: 'es-ES', USD: 'en-US',
};

/** Decimales de una moneda. Por defecto 2, salvo las que no usan fracción. */
export function currencyDecimals(currency: string | undefined | null): number {
  if (!currency) return 2;
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 0 : 2;
}

/**
 * Formatea un importe para mostrarlo a una persona.
 *
 * `amount` viene en unidades mayores (800 = ochocientos), que es como está hoy en
 * `Service.price`. Cuando se migre a unidades menores (DEF-002), el llamador deberá
 * convertir antes.
 */
export function formatMoney(
  amount: number | undefined | null,
  currency: string | undefined | null,
): string {
  const code = currency?.toUpperCase();
  const decimals = currencyDecimals(code);

  // Una entrada inválida no debe producir «NaN» en un mensaje al paciente.
  const value = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;

  const locale = (code && LOCALES[code]) || 'es';

  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);

  if (!code) {
    // Sin moneda no se asume ninguna: se devuelve solo la cifra.
    return formatted;
  }

  const symbol = SYMBOLS[code];
  // Moneda desconocida: código ISO, no un símbolo inventado.
  return symbol ? `${symbol}${formatted}` : `${formatted} ${code}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// DEF-002 — Dinero en unidades menores (enteros)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Por qué el dinero deja de ser `Float`.
 *
 * Un `double` no representa exactamente los decimales de base 10. `0.1 + 0.2` da
 * `0.30000000000000004`, y sumar veinte líneas de factura acumula ese error hasta que el
 * total mostrado no coincide con la suma de sus partes. En una factura, eso no es un
 * detalle de precisión: es una cifra que el cliente puede rebatir.
 *
 * La solución estándar es guardar **unidades menores como entero**: 1999 centavos en vez
 * de 19.99. Es lo que hace Stripe, y coincidir con el proveedor de pagos evita una
 * conversión más en el punto donde un error se convierte en un cobro equivocado.
 *
 * ## El redondeo tiene truco
 *
 * `Math.round(valor * 100)` parece suficiente y no lo es:
 *
 *     Math.round(1.005 * 100)   // → 100, no 101
 *     (1.005).toFixed(2)        // → "1.00", tampoco
 *
 * Porque `1.005` **ya se almacena** como `1.0049999999999998934`: el error no lo introduce
 * la multiplicación, viene en el literal. `toFixed` redondea ese valor real y acierta al
 * decir `1.00`.
 *
 * Lo que sí recupera la intención es desplazar el punto decimal mediante notación
 * exponencial (`Number("1.005e2")`): JavaScript reinterpreta la representación decimal
 * corta del número —la que imprime `toString`, y que es la que el usuario escribió— en vez
 * de operar sobre el binario acumulado.
 *
 * **Límite honesto:** esto recupera la intención de un literal escrito por una persona. No
 * inventa precisión que el `double` ya perdió en un cálculo largo. La solución de fondo es
 * no hacer aritmética monetaria en coma flotante, que es justamente lo que habilita esta
 * migración.
 */

/** Monedas sin fracción: el importe ya es la unidad menor. */
export function minorUnitFactor(currency: string | undefined | null): number {
  return currencyDecimals(currency) === 0 ? 1 : 100;
}

/**
 * Convierte unidades mayores a menores.
 *
 * `toMinorUnits(19.99, 'DOP')` → `1999`. `toMinorUnits(1500, 'CLP')` → `1500`, porque el
 * peso chileno no tiene fracción.
 *
 * Devuelve `null` ante una entrada que no es un importe: un `NaN` convertido a `0`
 * silenciaría un error de datos justo donde más caro sale.
 */
export function toMinorUnits(
  amount: number | undefined | null,
  currency: string | undefined | null,
): number | null {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;

  const decimals = currencyDecimals(currency);
  if (decimals === 0) {
    const whole = Math.round(amount);
    return Number.isSafeInteger(whole) ? whole : null;
  }

  // Desplazamiento del punto por notación exponencial: opera sobre la representación
  // decimal corta del número, no sobre el binario. Ver la nota de cabecera.
  const shifted = Number(`${amount}e${decimals}`);
  if (!Number.isFinite(shifted)) return null;

  const minor = Math.round(shifted);
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Convierte unidades menores a mayores. `1999` → `19.99`. */
export function fromMinorUnits(
  minor: number | undefined | null,
  currency: string | undefined | null,
): number {
  if (typeof minor !== 'number' || !Number.isFinite(minor)) return 0;
  return minor / minorUnitFactor(currency);
}

/**
 * Formatea un importe guardado en unidades menores.
 *
 * Esta es la función que debe usar la interfaz: recibe el entero tal y como está en la
 * base y no obliga a cada pantalla a acordarse de dividir.
 */
export function formatMinorUnits(
  minor: number | undefined | null,
  currency: string | undefined | null,
): string {
  return formatMoney(fromMinorUnits(minor, currency), currency);
}

/**
 * Precio de un servicio. Cero significa que la clínica no lo ha puesto: se dice «Sin
 * precio», no «0 €», que un paciente entendería como gratis.
 */
export function formatServicePrice(
  minor: number | undefined | null,
  currency: string | undefined | null,
  empty = 'Sin precio',
): string {
  return minor && minor > 0 ? formatMinorUnits(minor, currency) : empty;
}

/** Lo que lee el asistente cuando un servicio no tiene precio: sin esto lo daría por gratis. */
export const NO_PRICE_FOR_AGENT = 'precio NO publicado (di que lo confirma la clínica; no digas «gratis» ni «0» salvo que el nombre del servicio lo diga)';
