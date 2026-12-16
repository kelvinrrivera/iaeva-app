/**
 * Países en los que una clínica puede darse de alta, con lo que cambia en cada uno.
 *
 * Solo figuran mercados abiertos en `config/markets/registry.json` y con número de
 * emergencias verificado (`lib/ai/emergency-directory.ts`): lo comprueba
 * `tests/unit/countries.test.ts`. Añadir un país aquí sin abrirlo allí rompe la suite.
 *
 * Sin dependencias de servidor: lo usan el alta y Ajustes.
 */

export interface CountryTimezone {
  id: string;
  label: string;
}

export interface CountryConfig {
  code: string;
  name: string;
  /** Moneda propuesta al elegir el país. La clínica puede cambiarla (p. ej. a USD). */
  currency: string;
  locale: string;
  /** La primera es la propuesta. Varios países tienen más de una. */
  timezones: CountryTimezone[];
}

export const COUNTRIES: CountryConfig[] = [
  {
    code: 'DO', name: 'República Dominicana', currency: 'DOP', locale: 'es-DO',
    timezones: [{ id: 'America/Santo_Domingo', label: 'Santo Domingo' }],
  },
  {
    code: 'MX', name: 'México', currency: 'MXN', locale: 'es-MX',
    timezones: [
      { id: 'America/Mexico_City', label: 'Centro (Ciudad de México, Guadalajara, Monterrey)' },
      { id: 'America/Cancun', label: 'Sureste (Quintana Roo)' },
      { id: 'America/Chihuahua', label: 'Chihuahua' },
      { id: 'America/Mazatlan', label: 'Pacífico (Sinaloa, Nayarit, Baja California Sur)' },
      { id: 'America/Hermosillo', label: 'Sonora' },
      { id: 'America/Tijuana', label: 'Noroeste (Baja California)' },
    ],
  },
  {
    code: 'CO', name: 'Colombia', currency: 'COP', locale: 'es-CO',
    timezones: [{ id: 'America/Bogota', label: 'Bogotá' }],
  },
  {
    code: 'AR', name: 'Argentina', currency: 'ARS', locale: 'es-AR',
    timezones: [{ id: 'America/Argentina/Buenos_Aires', label: 'Argentina' }],
  },
  {
    code: 'CL', name: 'Chile', currency: 'CLP', locale: 'es-CL',
    timezones: [
      { id: 'America/Santiago', label: 'Chile continental' },
      { id: 'America/Punta_Arenas', label: 'Magallanes' },
      { id: 'Pacific/Easter', label: 'Isla de Pascua' },
    ],
  },
  {
    code: 'ES', name: 'España', currency: 'EUR', locale: 'es-ES',
    timezones: [
      { id: 'Europe/Madrid', label: 'Península y Baleares' },
      { id: 'Atlantic/Canary', label: 'Canarias' },
      { id: 'Africa/Ceuta', label: 'Ceuta y Melilla' },
    ],
  },
  {
    code: 'GT', name: 'Guatemala', currency: 'GTQ', locale: 'es-GT',
    timezones: [{ id: 'America/Guatemala', label: 'Guatemala' }],
  },
  {
    code: 'HN', name: 'Honduras', currency: 'HNL', locale: 'es-HN',
    timezones: [{ id: 'America/Tegucigalpa', label: 'Honduras' }],
  },
  {
    code: 'SV', name: 'El Salvador', currency: 'USD', locale: 'es-SV',
    timezones: [{ id: 'America/El_Salvador', label: 'El Salvador' }],
  },
  {
    code: 'CR', name: 'Costa Rica', currency: 'CRC', locale: 'es-CR',
    timezones: [{ id: 'America/Costa_Rica', label: 'Costa Rica' }],
  },
  {
    code: 'PA', name: 'Panamá', currency: 'USD', locale: 'es-PA',
    timezones: [{ id: 'America/Panama', label: 'Panamá' }],
  },
  {
    code: 'EC', name: 'Ecuador', currency: 'USD', locale: 'es-EC',
    timezones: [
      { id: 'America/Guayaquil', label: 'Ecuador continental' },
      { id: 'Pacific/Galapagos', label: 'Galápagos' },
    ],
  },
  {
    code: 'PE', name: 'Perú', currency: 'PEN', locale: 'es-PE',
    timezones: [{ id: 'America/Lima', label: 'Perú' }],
  },
  {
    code: 'PY', name: 'Paraguay', currency: 'PYG', locale: 'es-PY',
    timezones: [{ id: 'America/Asuncion', label: 'Paraguay' }],
  },
  {
    code: 'UY', name: 'Uruguay', currency: 'UYU', locale: 'es-UY',
    timezones: [{ id: 'America/Montevideo', label: 'Uruguay' }],
  },
];

/** Monedas que puede elegir una clínica: las de sus países y el dólar. */
export const SHOP_CURRENCIES = ['DOP', 'MXN', 'COP', 'ARS', 'CLP', 'GTQ', 'HNL', 'CRC', 'PEN', 'PYG', 'UYU', 'EUR', 'USD'] as const;
export type ShopCurrency = (typeof SHOP_CURRENCIES)[number];

export const COUNTRY_CODES = COUNTRIES.map((c) => c.code);

export function countryConfig(code: string | null | undefined): CountryConfig {
  return COUNTRIES.find((c) => c.code === (code ?? '').toUpperCase()) ?? COUNTRIES[0];
}

export function isValidTimezoneFor(country: string, timezone: string): boolean {
  return countryConfig(country).timezones.some((t) => t.id === timezone);
}

export interface ShopLocaleInput {
  country?: unknown;
  timezone?: unknown;
  currency?: unknown;
}

export type ShopLocaleResult =
  | { ok: true; data: { country: string; timezone: string; currency: string } }
  | { ok: false; error: string };

/**
 * Comprueba país, zona horaria y moneda de una clínica, completando lo que falte con
 * lo que ya tiene (`current`). Si cambia el país y la zona actual no es de ese país, se
 * propone la primera del nuevo; igual con la moneda, salvo que tenga USD.
 */
export function resolveShopLocale(
  input: ShopLocaleInput,
  current: { country: string; timezone: string; currency: string },
): ShopLocaleResult {
  const country = typeof input.country === 'string' ? input.country.toUpperCase() : current.country;
  if (!COUNTRY_CODES.includes(country)) {
    return { ok: false, error: 'Todavía no trabajamos en ese país.' };
  }
  const cfg = countryConfig(country);
  const countryChanged = country !== current.country;

  let timezone: string;
  if (typeof input.timezone === 'string') {
    if (!isValidTimezoneFor(country, input.timezone)) {
      return { ok: false, error: `La zona horaria no corresponde a ${cfg.name}.` };
    }
    timezone = input.timezone;
  } else {
    timezone = isValidTimezoneFor(country, current.timezone) ? current.timezone : cfg.timezones[0].id;
  }

  let currency: string;
  if (typeof input.currency === 'string') {
    if (!(SHOP_CURRENCIES as readonly string[]).includes(input.currency)) {
      return { ok: false, error: 'Moneda no admitida.' };
    }
    currency = input.currency;
  } else {
    currency = countryChanged && current.currency !== 'USD' ? cfg.currency : current.currency;
  }

  return { ok: true, data: { country, timezone, currency } };
}

/**
 * Propuesta inicial para el alta a partir de la zona horaria del navegador. Si no es de
 * ningún país abierto, República Dominicana.
 */
export function guessLocaleFromBrowser(): { country: string; timezone: string; currency: string } {
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { /* sin Intl */ }
  const aliases: Record<string, string> = { 'America/Buenos_Aires': 'America/Argentina/Buenos_Aires' };
  tz = aliases[tz] ?? tz;
  const match = COUNTRIES.find((c) => c.timezones.some((t) => t.id === tz)) ?? COUNTRIES[0];
  return { country: match.code, timezone: match.timezones.some((t) => t.id === tz) ? tz : match.timezones[0].id, currency: match.currency };
}

/** Todas las zonas horarias de los países abiertos (p. ej. para sedes en otro país). */
export const ALL_TIMEZONES: string[] = COUNTRIES.flatMap((c) => c.timezones.map((t) => t.id));
