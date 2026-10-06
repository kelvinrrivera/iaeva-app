/**
 * Fecha y hora por locale (T24).
 *
 * `lib/whatsapp/time-format.ts` resolvió el caso dominicano y lo dejó cableado: `12h`
 * siempre y `es-DO` siempre. Funciona en RD y falla en cuanto el producto sale de ahí —
 * España usa 24 h, y «2:30 PM» a un paciente madrileño se lee como un error del sistema.
 *
 * El dato de qué formato usa cada país **ya existía** en `cultural-context.ts`
 * (`use24hFormat`), pero nadie lo leía al formatear. Esto lo conecta.
 *
 * ## Por qué no se sustituye `time-format.ts`
 *
 * Sus funciones las usa el agente para comparar contra `scratch.lastSlotsOffered`, que
 * guarda `HH:mm` en hora local. Cambiarlas rompería esa correspondencia por un motivo
 * cosmético. Lo que es interno —`formatHHmm`, `formatYMD`— se queda como está; lo que ve
 * un paciente pasa por aquí.
 */

import { getCulturalConfig } from '@/lib/whatsapp/agent/cultural-context';

export interface DateTimeLocale {
  /** BCP-47 para `Intl`. */
  locale: string;
  timezone: string;
  /** `true` = 14:30; `false` = 2:30 PM. */
  use24h: boolean;
}

/**
 * Resuelve cómo formatear para una clínica.
 *
 * El **país** decide el formato horario, no el idioma: una clínica española que atiende a
 * alguien en inglés sigue diciendo las horas en 24 h, porque es la convención del sitio
 * donde está la cita. Confundirlo haría que la misma cita se expresara distinto según
 * quién pregunte.
 */
export function resolveDateTimeLocale(
  countryCode: string,
  timezone: string,
  preferredLocale?: string | null,
): DateTimeLocale {
  const cultural = getCulturalConfig(countryCode);

  // El idioma puede ser el que la persona pidió; el reloj es el del país.
  const locale = preferredLocale?.trim()
    ? preferredLocale.trim()
    : `es-${countryCode.toUpperCase()}`;

  return { locale, timezone, use24h: cultural.use24hFormat };
}

/** Hora sola: «14:30» o «2:30 PM» según el país. */
export function formatTime(d: Date, cfg: DateTimeLocale): string {
  try {
    return new Intl.DateTimeFormat(cfg.locale, {
      timeZone: cfg.timezone,
      hour: cfg.use24h ? '2-digit' : 'numeric',
      minute: '2-digit',
      hour12: !cfg.use24h,
    })
      .format(d)
      // `Intl` mete un espacio fino antes de AM/PM que en WhatsApp se ve raro.
      .replace(/ | /g, ' ');
  } catch {
    // Un locale inválido no puede dejar a alguien sin saber a qué hora es su cita.
    return d.toISOString().slice(11, 16);
  }
}

/** Fecha sola: «viernes, 9 de octubre». */
export function formatDate(d: Date, cfg: DateTimeLocale): string {
  try {
    return new Intl.DateTimeFormat(cfg.locale, {
      timeZone: cfg.timezone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/**
 * Fecha y hora juntas, como se le dice a un paciente.
 *
 * La conjunción cambia con el idioma: «a las» en castellano, «at» en inglés, «à» en
 * francés. Dejarla fija produciría «viernes, 9 de octubre a las 2:30 PM» para alguien a
 * quien se le escribe en inglés.
 */
export function formatDateTime(d: Date, cfg: DateTimeLocale): string {
  const fecha = formatDate(d, cfg);
  const hora = formatTime(d, cfg);
  return `${fecha} ${conjuncion(cfg.locale)} ${hora}`;
}

/** Conjunción entre fecha y hora. Castellano por defecto: es el mercado del producto. */
function conjuncion(locale: string): string {
  const lang = locale.split('-')[0].toLowerCase();
  switch (lang) {
    case 'en': return 'at';
    case 'pt': return 'às';
    case 'fr': return 'à';
    case 'ht': return 'nan';
    default: return 'a las';
  }
}

/**
 * ¿Este país usa reloj de 24 horas?
 *
 * Expuesto aparte porque el prompt del asistente lo necesita para instruir al modelo, y
 * ahí no hay un `Date` que formatear.
 */
export function uses24hClock(countryCode: string): boolean {
  return getCulturalConfig(countryCode).use24hFormat;
}
