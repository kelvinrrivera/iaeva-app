/**
 * T24 — Fecha y hora por locale.
 *
 * El caso que motivó esto: `formatDateTime12h` forzaba `es-DO` y 12 h siempre. Para una
 * clínica española producía «2:30 PM», que a un paciente madrileño se le lee como un
 * error del sistema.
 */

import { describe, it, expect } from 'vitest';
import {
  resolveDateTimeLocale,
  formatTime,
  formatDate,
  formatDateTime,
  uses24hClock,
} from '@/lib/localization/datetime';

/** Viernes 2026-10-09, 14:30 UTC. */
const D = new Date('2026-10-09T14:30:00Z');

const RD = resolveDateTimeLocale('DO', 'America/Santo_Domingo');
const ES = resolveDateTimeLocale('ES', 'Europe/Madrid');

describe('T24 — el país decide el reloj', () => {
  it('República Dominicana usa 12 h', () => {
    expect(uses24hClock('DO')).toBe(false);
    // 14:30 UTC = 10:30 en Santo Domingo.
    expect(formatTime(D, RD)).toMatch(/10:30\s*(AM|a\.?\s?m\.?)/i);
  });

  it('España usa 24 h', () => {
    expect(uses24hClock('ES')).toBe(true);
    // 14:30 UTC = 16:30 en Madrid.
    expect(formatTime(D, ES)).toContain('16:30');
    expect(formatTime(D, ES)).not.toMatch(/PM|p\.?\s?m\.?/i);
  });

  it('Argentina y Chile también usan 24 h', () => {
    expect(uses24hClock('AR')).toBe(true);
    expect(uses24hClock('CL')).toBe(true);
  });

  it('México y Colombia usan 12 h', () => {
    expect(uses24hClock('MX')).toBe(false);
    expect(uses24hClock('CO')).toBe(false);
  });

  it('un país desconocido usa el formato del producto', () => {
    // No se inventa una convención: se usa la de por defecto, que es 12 h.
    expect(uses24hClock('ZZ')).toBe(false);
  });
});

describe('T24 — la zona horaria se respeta', () => {
  it('la misma hora UTC se expresa distinto en cada sede', () => {
    const rd = formatTime(D, RD);
    const es = formatTime(D, ES);
    expect(rd).not.toBe(es);
  });

  it('la fecha puede cambiar de día según la zona', () => {
    // 2026-10-09 23:30 UTC ya es día 10 en Madrid.
    const tarde = new Date('2026-10-09T23:30:00Z');
    expect(formatDate(tarde, ES)).toMatch(/10 de octubre|sábado/i);
    expect(formatDate(tarde, RD)).toMatch(/9 de octubre|viernes/i);
  });
});

describe('T24 — el idioma de la persona, el reloj del país', () => {
  it('atender en inglés no cambia el reloj de la clínica', () => {
    // Una clínica española que atiende en inglés sigue diciendo 24 h: es la convención
    // del sitio donde está la cita.
    const cfg = resolveDateTimeLocale('ES', 'Europe/Madrid', 'en');
    expect(cfg.use24h).toBe(true);
    expect(formatTime(D, cfg)).toContain('16:30');
  });

  it('la preferencia de idioma se usa para el texto', () => {
    const cfg = resolveDateTimeLocale('DO', 'America/Santo_Domingo', 'en');
    expect(cfg.locale).toBe('en');
  });

  it('sin preferencia se usa el del país', () => {
    expect(resolveDateTimeLocale('DO', 'America/Santo_Domingo').locale).toBe('es-DO');
    expect(resolveDateTimeLocale('ES', 'Europe/Madrid').locale).toBe('es-ES');
  });
});

describe('T24 — la conjunción sigue al idioma', () => {
  it('castellano dice «a las»', () => {
    expect(formatDateTime(D, RD)).toContain('a las');
  });

  it('inglés dice «at»', () => {
    const cfg = resolveDateTimeLocale('DO', 'America/Santo_Domingo', 'en');
    const s = formatDateTime(D, cfg);
    expect(s).toContain(' at ');
    expect(s).not.toContain('a las');
  });

  it('portugués dice «às»', () => {
    const cfg = resolveDateTimeLocale('DO', 'America/Santo_Domingo', 'pt-BR');
    expect(formatDateTime(D, cfg)).toContain('às');
  });

  it('criollo haitiano dice «nan»', () => {
    const cfg = resolveDateTimeLocale('DO', 'America/Santo_Domingo', 'ht');
    expect(formatDateTime(D, cfg)).toContain('nan');
  });
});

describe('T24 — un locale inválido no deja sin hora', () => {
  it('se degrada a una hora legible', () => {
    // Alguien tiene una cita; no saberla por un dato de configuración mal escrito es
    // peor que verla en un formato que no es el suyo.
    const roto = { locale: '@@no-existe@@', timezone: 'America/Santo_Domingo', use24h: false };
    const s = formatTime(D, roto);
    expect(s).toMatch(/\d{1,2}:\d{2}/);
  });

  it('una zona horaria inválida tampoco', () => {
    const roto = { locale: 'es-DO', timezone: 'No/Existe', use24h: false };
    expect(formatTime(D, roto)).toMatch(/\d{1,2}:\d{2}/);
  });
});

describe('T24 — el espacio fino de Intl no llega al mensaje', () => {
  it('no hay caracteres invisibles antes de AM/PM', () => {
    // `Intl` mete U+202F, que en WhatsApp se ve como un hueco raro.
    const s = formatTime(D, RD);
    expect(s).not.toMatch(/[  ]/);
  });
});
