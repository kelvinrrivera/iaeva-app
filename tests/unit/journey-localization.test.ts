/**
 * T41 — Localización del recorrido completo.
 *
 * El plan nombra los casos a probar: «"ahorita", "el viernes", "a las cuatro", cambios de
 * idioma y pacientes internacionales». Están todos aquí.
 *
 * El que más importa es «ahorita»: significa *ya mismo* en RD y *dentro de un rato* en
 * México. Una cita agendada por esa diferencia sale el día equivocado.
 */

import { describe, it, expect } from 'vitest';
import {
  resolveJourneyLocale,
  defaultAddressForCountry,
  readTemporalExpression,
  isUsableName,
  greetingFor,
  toneInstructions,
  type ClinicDefaults,
} from '@/lib/localization/journey';

const CLINICA_RD: ClinicDefaults = {
  countryCode: 'DO',
  locale: 'es',
  addressForm: 'tu',
  timezone: 'America/Santo_Domingo',
};

describe('T41 — la preferencia individual gana', () => {
  it('sin preferencia se usa el default de la clínica', () => {
    const r = resolveJourneyLocale(CLINICA_RD);
    expect(r.locale).toBe('es');
    expect(r.addressForm).toBe('tu');
    expect(r.localeSource).toBe('clinic');
  });

  it('el idioma pedido por la persona manda', () => {
    const r = resolveJourneyLocale(CLINICA_RD, { preferredLocale: 'pt-BR' });
    expect(r.locale).toBe('pt-BR');
    expect(r.localeSource).toBe('client');
  });

  it('el tratamiento pedido manda sobre la estadística del país', () => {
    // Si alguien pidió usted, seguir tuteándole «porque en su país se tutea» es ignorar
    // lo que dijo por una estadística.
    const r = resolveJourneyLocale(CLINICA_RD, { preferredAddress: 'usted' });
    expect(r.addressForm).toBe('usted');
    expect(r.addressSource).toBe('client');
  });

  it('un tratamiento inválido no se acepta', () => {
    // Un valor libre acabaría en el prompt del modelo.
    const r = resolveJourneyLocale(CLINICA_RD, { preferredAddress: 'majestad' });
    expect(r.addressForm).toBe('tu');
    expect(r.addressSource).toBe('clinic');
  });

  it('el locale se normaliza', () => {
    expect(resolveJourneyLocale(CLINICA_RD, { preferredLocale: 'PT-br' }).locale)
      .toBe('pt-BR');
    expect(resolveJourneyLocale(CLINICA_RD, { preferredLocale: 'es_DO' }).locale)
      .toBe('es-DO');
  });

  it('un locale vacío no es una preferencia', () => {
    const r = resolveJourneyLocale(CLINICA_RD, { preferredLocale: '   ' });
    expect(r.locale).toBe('es');
    expect(r.localeSource).toBe('clinic');
  });
});

describe('T41 — locale no es jurisdicción', () => {
  it('hablar portugués no cambia la jurisdicción', () => {
    // Atender en portugués no somete la cita a la ley brasileña. La jurisdicción la fija
    // dónde opera la clínica.
    const r = resolveJourneyLocale(CLINICA_RD, { preferredLocale: 'pt-BR' });
    expect(r.locale).toBe('pt-BR');
    expect(r.jurisdiction).toBe('DO');
  });

  it('la zona horaria sigue siendo la de la clínica', () => {
    const r = resolveJourneyLocale(CLINICA_RD, { preferredLocale: 'es-AR' });
    expect(r.timezone).toBe('America/Santo_Domingo');
  });

  it('un paciente internacional no mueve el mercado', () => {
    const clinicaES: ClinicDefaults = {
      countryCode: 'ES', locale: 'es', addressForm: 'tu', timezone: 'Europe/Madrid',
    };
    const r = resolveJourneyLocale(clinicaES, {
      preferredLocale: 'ht', preferredAddress: 'usted',
    });

    expect(r.locale).toBe('ht');
    expect(r.addressForm).toBe('usted');
    expect(r.jurisdiction).toBe('ES');
  });
});

describe('T41 — tratamiento por defecto del país', () => {
  it('Argentina vosea', () => {
    expect(defaultAddressForCountry('AR')).toBe('vos');
  });

  it('Colombia ustedea', () => {
    expect(defaultAddressForCountry('CO')).toBe('usted');
  });

  it('un país desconocido usa usted', () => {
    // Tutear a quien esperaba usted molesta más que lo contrario; con alguien a quien no
    // conocemos, el coste del error es asimétrico.
    expect(defaultAddressForCountry('ZZ')).toBe('usted');
  });

  it('no distingue mayúsculas', () => {
    expect(defaultAddressForCountry('ar')).toBe('vos');
  });
});

describe('T41 — «ahorita»', () => {
  it('se marca como ambiguo', () => {
    // En RD es «ya mismo»; en México puede ser mañana.
    const r = readTemporalExpression('me la puedes poner ahorita');
    expect(r.ambiguous).toBe(true);
    expect(r.kinds).toContain('relative_vague');
  });

  it('no se resuelve por país', () => {
    // Acertar el 80% de las veces significa fallar el 20% de las citas.
    const rd = readTemporalExpression('ahorita', { locale: 'es-DO' });
    const mx = readTemporalExpression('ahorita', { locale: 'es-MX' });
    expect(rd.ambiguous).toBe(true);
    expect(mx.ambiguous).toBe(true);
  });

  it('otras expresiones vagas también', () => {
    for (const t of ['al rato', 'más tarde', 'luego', 'en un rato', 'cuanto antes']) {
      expect(readTemporalExpression(t).ambiguous, t).toBe(true);
    }
  });

  it('la pregunta ofrece opciones concretas', () => {
    // «¿hoy o otro día?» se responde en dos palabras; «¿puedes precisar?» obliga a
    // redactar otra vez y suele producir la misma ambigüedad.
    const r = readTemporalExpression('ahorita');
    expect(r.clarification).toMatch(/hoy mismo o a otro día/i);
  });
});

describe('T41 — «el viernes»', () => {
  it('un día sin cualificar es ambiguo', () => {
    // Puede ser dentro de 1 día o de 8.
    const r = readTemporalExpression('me viene bien el viernes');
    expect(r.ambiguous).toBe(true);
    expect(r.kinds).toContain('weekday_unqualified');
  });

  it('«este viernes» no lo es', () => {
    const r = readTemporalExpression('este viernes a las 10 de la mañana');
    expect(r.kinds).not.toContain('weekday_unqualified');
  });

  it('«el viernes que viene» tampoco', () => {
    const r = readTemporalExpression('el viernes que viene a las 16:00');
    expect(r.ambiguous).toBe(false);
  });

  it('«el próximo martes» tampoco', () => {
    const r = readTemporalExpression('el próximo martes a las 09:00');
    expect(r.kinds).not.toContain('weekday_unqualified');
  });
});

describe('T41 — «a las cuatro»', () => {
  it('una hora sin meridiano es ambigua', () => {
    const r = readTemporalExpression('a las cuatro');
    expect(r.ambiguous).toBe(true);
    expect(r.kinds).toContain('hour_no_meridiem');
  });

  it('en cifras también', () => {
    const r = readTemporalExpression('a las 4');
    expect(r.kinds).toContain('hour_no_meridiem');
  });

  it('«a las 4 de la tarde» no lo es', () => {
    const r = readTemporalExpression('este viernes a las 4 de la tarde');
    expect(r.ambiguous).toBe(false);
  });

  it('«a las 16:00» no lo es', () => {
    // Fuera del rango 1–12 no hay ambigüedad posible.
    const r = readTemporalExpression('este viernes a las 16:00');
    expect(r.kinds).not.toContain('hour_no_meridiem');
  });

  it('«a las 4 pm» no lo es', () => {
    const r = readTemporalExpression('este viernes a las 4 pm');
    expect(r.ambiguous).toBe(false);
  });

  it('la pregunta distingue mañana de tarde', () => {
    const r = readTemporalExpression('este viernes a las cuatro');
    expect(r.clarification).toMatch(/mañana o de la tarde/i);
  });
});

describe('T41 — varias ambigüedades a la vez', () => {
  it('se preguntan todas', () => {
    const r = readTemporalExpression('el viernes a las cuatro');
    expect(r.kinds).toContain('weekday_unqualified');
    expect(r.kinds).toContain('hour_no_meridiem');
    expect(r.clarification).toMatch(/esta semana/i);
    expect(r.clarification).toMatch(/mañana o de la tarde/i);
  });

  it('una expresión completa no pregunta nada', () => {
    const r = readTemporalExpression('el viernes que viene a las 10 de la mañana');
    expect(r.ambiguous).toBe(false);
    expect(r.clarification).toBeNull();
  });
});

describe('T41 — nombres', () => {
  it('un nombre normal es utilizable', () => {
    expect(isUsableName('María Fernanda')).toBe(true);
  });

  it('un nombre en alfabeto no latino también', () => {
    // Son nombres válidos.
    expect(isUsableName('Даша')).toBe(true);
    expect(isUsableName('李明')).toBe(true);
  });

  it('un perfil con teléfono no es un nombre', () => {
    expect(isUsableName('+1 809 555 1234')).toBe(false);
  });

  it('cadenas vacías o de un carácter no valen', () => {
    expect(isUsableName('')).toBe(false);
    expect(isUsableName('  ')).toBe(false);
    expect(isUsableName('X')).toBe(false);
    expect(isUsableName(null)).toBe(false);
  });

  it('símbolos de un campo mal rellenado no valen', () => {
    expect(isUsableName('???')).toBe(false);
    expect(isUsableName('cliente@test')).toBe(false);
  });

  it('el saludo omite el nombre si no es utilizable', () => {
    // Un saludo genérico es correcto; uno con el nombre mal es un error visible.
    expect(greetingFor('+18095551234', 'tu')).toBe('Hola.');
    expect(greetingFor(null, 'usted')).toBe('Hola.');
  });

  it('el saludo usa solo el primer nombre', () => {
    expect(greetingFor('María Fernanda Gómez', 'tu')).toBe('Hola, María.');
  });
});

describe('T41 — instrucciones de tono', () => {
  it('el voseo se instruye explícitamente', () => {
    const clinicaAR: ClinicDefaults = {
      countryCode: 'AR', locale: 'es', addressForm: 'vos', timezone: 'America/Buenos_Aires',
    };
    const t = toneInstructions(resolveJourneyLocale(clinicaAR));
    expect(t).toMatch(/vos tenés/i);
  });

  it('una preferencia declarada se refuerza', () => {
    const t = toneInstructions(
      resolveJourneyLocale(CLINICA_RD, { preferredAddress: 'usted' }),
    );
    expect(t).toMatch(/usted/i);
    expect(t).toMatch(/lo pidió expresamente/i);
  });

  it('siempre prohíbe inferir identidad', () => {
    // El plan lo exige: no estereotipar ni inferir identidad por acento.
    const t = toneInstructions(resolveJourneyLocale(CLINICA_RD));
    expect(t).toMatch(/nunca supongas el origen/i);
  });

  it('incluye la jerga prohibida del país', () => {
    const t = toneInstructions(resolveJourneyLocale(CLINICA_RD));
    expect(t).toMatch(/No uses:/);
  });
});
