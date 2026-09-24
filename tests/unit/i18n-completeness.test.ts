/**
 * T24 — Registro de idiomas.
 *
 * La regla que estas pruebas defienden: **la existencia de un fichero de traducción no
 * habilita su idioma.**
 *
 * El fallo que evita es concreto y silencioso. Alguien añade `messages/pt.json` con una
 * traducción automática para probar; el selector lo ofrece; una clínica brasileña lo elige;
 * y sus pacientes reciben mensajes de salud con errores que nadie revisó. El aviso legal
 * —lo que menos margen tiene— sale traducido por una máquina.
 */

import { describe, it, expect } from 'vitest';
import {
  listLocales,
  getLocale,
  enabledLocales,
  isLocaleEnabled,
  resolveLocale,
  pendingLocales,
  canOnboardInLocale,
} from '@/lib/i18n/locales';

describe('T24 — solo se ofrece lo revisado', () => {
  it('el castellano está habilitado', () => {
    expect(isLocaleEnabled('es')).toBe(true);
  });

  it('ningún idioma sin revisar se ofrece', () => {
    // El punto entero: figurar en el catálogo no es estar disponible.
    for (const code of ['en', 'pt-BR', 'ht']) {
      expect(isLocaleEnabled(code), code).toBe(false);
    }
  });

  it('habilitar exige AMBAS revisiones', () => {
    // Interfaz traducida pero avisos legales sin aprobar no basta: el alta pasa por
    // aceptar esos avisos, y aceptarlos en un idioma que no se entiende no es aceptarlos.
    for (const l of enabledLocales()) {
      expect(l.uiReviewed, l.code).toBe(true);
      expect(l.legalNoticesApproved, l.code).toBe(true);
    }
  });

  it('todo idioma habilitado declara quién lo revisó', () => {
    for (const l of enabledLocales()) {
      expect(l.reviewedBy, `${l.code} habilitado sin revisor`).toBeTruthy();
      expect(l.reviewedAt, `${l.code} habilitado sin fecha`).toBeTruthy();
    }
  });

  it('un código inventado no está habilitado', () => {
    expect(isLocaleEnabled('xx')).toBe(false);
    expect(getLocale('xx')).toBeNull();
  });
});

describe('T24 — resolución de idioma', () => {
  it('un idioma no habilitado cae al castellano', () => {
    expect(resolveLocale('pt-BR')).toBe('es');
    expect(resolveLocale('en')).toBe('es');
  });

  it('no se degrada a un idioma «cercano»', () => {
    // `pt-BR` → `es` y no a un portugués a medias. Alguien que pide portugués y recibe
    // castellano lo nota y pide ayuda; un portugués mal traducido podría no notarlo.
    expect(resolveLocale('pt-BR')).not.toBe('pt');
    expect(resolveLocale('pt')).not.toBe('pt-BR');
  });

  it('nulo o vacío cae al castellano', () => {
    expect(resolveLocale(null)).toBe('es');
    expect(resolveLocale(undefined)).toBe('es');
    expect(resolveLocale('')).toBe('es');
  });

  it('un idioma habilitado se respeta', () => {
    expect(resolveLocale('es-DO')).toBe('es-DO');
  });
});

describe('T24 — el alta se bloquea sin avisos legales traducidos', () => {
  it('no se puede dar de alta en un idioma sin avisos aprobados', () => {
    // «Avisos legales sin traducción aprobada bloquean el alta correspondiente.»
    for (const code of ['en', 'pt-BR', 'ht']) {
      expect(canOnboardInLocale(code), code).toBe(false);
    }
  });

  it('sí en castellano', () => {
    expect(canOnboardInLocale('es')).toBe(true);
  });
});

describe('T24 — el trabajo pendiente es una lista concreta', () => {
  it('cada idioma pendiente dice qué le falta', () => {
    const pendientes = pendingLocales();
    expect(pendientes.length).toBeGreaterThan(0);

    for (const p of pendientes) {
      expect(p.missing.length).toBeGreaterThan(0);
      for (const m of p.missing) expect(m.length).toBeGreaterThan(5);
    }
  });

  it('ningún idioma pendiente declara revisor', () => {
    // Un revisor anotado en un idioma sin revisar sería una firma falsa.
    for (const p of pendingLocales()) {
      expect(getLocale(p.code)!.reviewedBy, p.code).toBeNull();
    }
  });

  it('el criollo haitiano figura como pendiente, no como ausente', () => {
    // Relevante en RD. Figura para que el trabajo sea visible, no para ofrecerlo.
    const ht = getLocale('ht');
    expect(ht).not.toBeNull();
    expect(ht!.uiReviewed).toBe(false);
    // Y la nota explica por qué no se habilita por proximidad geográfica.
    expect(ht!.notes).toMatch(/revisor|hablante/i);
  });
});

describe('T24 — catálogo', () => {
  it('cada idioma tiene nombre nativo para el selector', () => {
    // Un selector que dice «Haitian Creole» en inglés no ayuda a quien lo busca.
    for (const l of listLocales()) {
      expect(l.nativeName.length).toBeGreaterThan(1);
    }
  });

  it('cada idioma explica su situación', () => {
    for (const l of listLocales()) {
      expect(l.notes.length).toBeGreaterThan(20);
    }
  });
});
