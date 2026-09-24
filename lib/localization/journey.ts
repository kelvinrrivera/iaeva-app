/**
 * Localización del recorrido completo (T41).
 *
 * Extiende el tono por país de `cultural-context.ts` a lo que el plan pide de verdad:
 * preferencia **individual**, ambigüedad temporal y nombres.
 *
 * ## Locale no es jurisdicción
 *
 * Es la confusión que el plan nombra expresamente, y tiene consecuencias legales. Atender
 * a alguien en portugués **no** somete su cita a la ley brasileña: la jurisdicción la fija
 * dónde opera la clínica, no en qué idioma se habla. Por eso `preferredLocale` vive en
 * `Client` y el mercado vive en `Shop`, y este módulo nunca deriva uno del otro.
 *
 * Lo mismo con la identidad: no se infiere de un acento, de un nombre ni de un prefijo
 * telefónico. Una persona con nombre portugués puede llevar treinta años en Santo Domingo.
 *
 * ## «Ahorita» significa cosas opuestas
 *
 * En República Dominicana es **ya mismo**; en México es **dentro de un rato**, y puede ser
 * mañana. Es el ejemplo que el plan pide probar, y el motivo es que una cita agendada por
 * esa diferencia sale el día equivocado y el paciente se entera al llegar.
 *
 * La regla de este módulo: **ante ambigüedad, no se resuelve — se pregunta.** Adivinar
 * produce una fecha plausible y equivocada, que es peor que no tener ninguna, porque nadie
 * la revisa.
 */

import { getCulturalConfig } from '@/lib/whatsapp/agent/cultural-context';

/** Cómo se trata a la persona. */
export type AddressForm = 'tu' | 'usted' | 'vos';

export interface ClinicDefaults {
  /** País donde opera la clínica. Determina jurisdicción y tono por defecto. */
  countryCode: string;
  /** Idioma por defecto de la clínica, BCP-47. */
  locale: string;
  /** Tratamiento por defecto. */
  addressForm: AddressForm;
  timezone: string;
}

export interface ClientPreferences {
  /** `null` = sin preferencia declarada; se usa el de la clínica. */
  preferredLocale?: string | null;
  preferredAddress?: string | null;
}

export interface ResolvedJourneyLocale {
  locale: string;
  addressForm: AddressForm;
  /** Siempre el de la clínica. La preferencia del paciente **no** lo cambia. */
  jurisdiction: string;
  timezone: string;
  /** De dónde salió cada decisión, para poder explicarla en el panel. */
  localeSource: 'client' | 'clinic';
  addressSource: 'client' | 'clinic';
}

/** Tratamientos admitidos. Un valor libre acabaría en el prompt del modelo. */
const ADDRESS_FORMS: ReadonlySet<string> = new Set(['tu', 'usted', 'vos']);

/**
 * Tratamiento por defecto de cada país.
 *
 * Es un **punto de partida**, no una afirmación sobre las personas. Un argentino puede
 * preferir el usted; en cuanto lo diga, su preferencia gana.
 */
const DEFAULT_ADDRESS_BY_COUNTRY: Record<string, AddressForm> = {
  AR: 'vos',
  UY: 'vos',
  PY: 'vos',
  CO: 'usted',
  CR: 'usted',
  ES: 'tu',
  MX: 'tu',
  DO: 'tu',
  CL: 'tu',
  PE: 'tu',
};

/**
 * Resuelve idioma y tratamiento para una interacción.
 *
 * **La preferencia individual gana sobre el default de la clínica.** Es el primer punto de
 * T41, y el motivo es simple: si alguien pidió que le hablen de usted, seguir tuteándole
 * porque «en su país se tutea» es ignorar lo que dijo por una estadística.
 *
 * Lo que la preferencia **no** cambia nunca es la jurisdicción.
 */
export function resolveJourneyLocale(
  clinic: ClinicDefaults,
  client: ClientPreferences = {},
): ResolvedJourneyLocale {
  const preferido = normalizeLocale(client.preferredLocale);

  const address =
    client.preferredAddress && ADDRESS_FORMS.has(client.preferredAddress)
      ? (client.preferredAddress as AddressForm)
      : null;

  return {
    locale: preferido ?? clinic.locale,
    addressForm: address ?? clinic.addressForm,
    // Siempre de la clínica. Ver la nota de cabecera.
    jurisdiction: clinic.countryCode.toUpperCase(),
    timezone: clinic.timezone,
    localeSource: preferido ? 'client' : 'clinic',
    addressSource: address ? 'client' : 'clinic',
  };
}

/** Tratamiento por defecto de un país, o `usted` si no se conoce. */
export function defaultAddressForCountry(countryCode: string): AddressForm {
  // `usted` ante lo desconocido: tutear a quien esperaba usted molesta más que lo
  // contrario, y con alguien a quien no conocemos el coste del error es asimétrico.
  return DEFAULT_ADDRESS_BY_COUNTRY[countryCode.toUpperCase()] ?? 'usted';
}

/** Normaliza un locale BCP-47. Devuelve `null` si está vacío o es ilegible. */
function normalizeLocale(raw: string | null | undefined): string | null {
  const t = (raw ?? '').trim();
  if (!t) return null;
  // `es-do` → `es-DO`; `PT-br` → `pt-BR`.
  const [lang, region] = t.split(/[-_]/);
  if (!lang) return null;
  return region ? `${lang.toLowerCase()}-${region.toUpperCase()}` : lang.toLowerCase();
}

// ─────────────────────────────────────────────────────────────────────────────
// Ambigüedad temporal
// ─────────────────────────────────────────────────────────────────────────────

export type TemporalAmbiguity =
  | 'relative_vague'    // «ahorita», «al rato», «más tarde»
  | 'weekday_unqualified' // «el viernes»: ¿este o el que viene?
  | 'hour_no_meridiem'  // «a las cuatro»: ¿4:00 o 16:00?
  | 'date_no_year';     // «el 3 de marzo» cuando ya pasó

export interface TemporalReading {
  /** ¿Hay que preguntar antes de tocar la agenda? */
  ambiguous: boolean;
  kinds: TemporalAmbiguity[];
  /** Pregunta concreta para desambiguar. `null` si no hace falta. */
  clarification: string | null;
}

/**
 * Expresiones relativas cuyo significado **cambia por país**.
 *
 * `ahorita` es el caso de manual: en RD es «ya mismo», en México puede ser mañana. No se
 * resuelve por país, porque el paciente puede no ser del país de la clínica y porque
 * acertar el 80% de las veces significa fallar el 20% de las citas.
 */
const VAGUE_RELATIVE = /\b(ahorita|ahora mismo|al rato|más tarde|mas tarde|luego|enseguida|en un rato|pronto|cuanto antes)\b/i;

/** Día de la semana sin decir cuál: «el viernes» puede ser dentro de 1 día o de 8. */
const WEEKDAY = /\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\b/i;

/** «este», «el que viene», «próximo»: cualifican el día y quitan la ambigüedad. */
const WEEKDAY_QUALIFIER = /\b(este|esta|pr[oó]xim[oa]|que viene|siguiente|pasado)\b/i;

/** Hora sin AM/PM ni referencia: «a las cuatro» son dos horas distintas. */
const HOUR_BARE = /\b(?:a\s+las?\s+)?(?:(\d{1,2})(?::(\d{2}))?|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\b/i;

/** Marcas que resuelven la hora. */
const MERIDIEM = /\b(a\.?m\.?|p\.?m\.?|de la mañana|de la tarde|de la noche|del mediodía|mediod[ií]a|madrugada|horas)\b/i;

/**
 * ¿Esta expresión temporal se puede usar para agendar?
 *
 * Conservador a propósito. El coste de preguntar es un mensaje; el de no preguntar es una
 * cita el día equivocado que el paciente descubre al llegar, habiendo pedido permiso en
 * el trabajo.
 */
export function readTemporalExpression(
  text: string,
  opts: { locale?: string } = {},
): TemporalReading {
  const kinds: TemporalAmbiguity[] = [];
  const t = text.trim();

  if (VAGUE_RELATIVE.test(t)) kinds.push('relative_vague');

  if (WEEKDAY.test(t) && !WEEKDAY_QUALIFIER.test(t)) {
    kinds.push('weekday_unqualified');
  }

  // Una hora sin meridiano solo es ambigua si cae en el rango 1–12: «a las 17» no lo es.
  if (!MERIDIEM.test(t)) {
    const m = t.match(HOUR_BARE);
    if (m) {
      const num = m[1] ? Number(m[1]) : wordToHour(m[0]);
      if (num !== null && num >= 1 && num <= 12) {
        kinds.push('hour_no_meridiem');
      }
    }
  }

  if (kinds.length === 0) {
    return { ambiguous: false, kinds: [], clarification: null };
  }

  return {
    ambiguous: true,
    kinds,
    clarification: buildClarification(kinds, opts.locale ?? 'es'),
  };
}

/** Horas escritas con letra. */
const HOUR_WORDS: Record<string, number> = {
  una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6,
  siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
};

function wordToHour(raw: string): number | null {
  const w = raw.toLowerCase().replace(/^a\s+las?\s+/, '').trim();
  return HOUR_WORDS[w] ?? null;
}

/**
 * Pregunta para desambiguar.
 *
 * **Ofrece opciones concretas** en vez de pedir que la persona reformule: «¿a las 4 de la
 * tarde o de la mañana?» se responde en dos palabras; «¿puedes precisar la hora?» obliga a
 * redactar otra vez y suele producir la misma ambigüedad.
 */
function buildClarification(kinds: TemporalAmbiguity[], _locale: string): string {
  const partes: string[] = [];

  if (kinds.includes('relative_vague')) {
    partes.push('¿te refieres a hoy mismo o a otro día?');
  }
  if (kinds.includes('weekday_unqualified')) {
    partes.push('¿es esta semana o la que viene?');
  }
  if (kinds.includes('hour_no_meridiem')) {
    partes.push('¿de la mañana o de la tarde?');
  }

  const pregunta = partes.join(' Y ');
  return `Para no equivocarme con la cita: ${pregunta}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Nombres
// ─────────────────────────────────────────────────────────────────────────────

/**
 * ¿Se puede usar este nombre tal cual en un mensaje?
 *
 * Un nombre transcrito de un audio puede venir mal. Escribir «Hola, Marisa» a quien se
 * llama Maricela es peor que no usar el nombre: señala que no se escuchó bien.
 *
 * Esto **no valida identidad ni corrige ortografía**: solo detecta que lo recibido no
 * parece un nombre utilizable.
 */
export function isUsableName(raw: string | null | undefined): boolean {
  const n = (raw ?? '').trim();
  if (n.length < 2 || n.length > 60) return false;

  // Dígitos o símbolos: viene de un campo mal rellenado o de un perfil de WhatsApp con
  // emoji y teléfono.
  if (/[\d@#$%^&*_=+<>{}[\]\\/|]/.test(n)) return false;

  // Al menos una letra. Cubre alfabetos no latinos, que son nombres válidos.
  if (!/\p{L}/u.test(n)) return false;

  return true;
}

/**
 * Saludo con nombre, o sin él si el nombre no es utilizable.
 *
 * Prefiere omitirlo antes que equivocarse: un saludo genérico es correcto, uno con el
 * nombre mal es un error visible.
 */
export function greetingFor(
  name: string | null | undefined,
  address: AddressForm,
): string {
  const usable = isUsableName(name) ? (name as string).trim().split(/\s+/)[0] : null;

  // El saludo no cambia con el tratamiento; lo que cambia es el resto de la conversación.
  // Se acepta `address` para que la firma no obligue a recalcularlo fuera.
  void address;

  return usable ? `Hola, ${usable}.` : 'Hola.';
}

/**
 * Instrucciones de tono para el modelo, combinando país y preferencia individual.
 *
 * El país aporta el registro; la preferencia individual **manda** sobre el tratamiento.
 * Se devuelve texto para el system prompt, que es donde el modelo lo usa — y por eso no
 * se interpola nada que venga del paciente.
 */
export function toneInstructions(resolved: ResolvedJourneyLocale): string {
  const cultural = getCulturalConfig(resolved.jurisdiction);

  const trato =
    resolved.addressForm === 'vos'
      ? 'Trata a la persona de "vos" (voseo rioplatense: "vos tenés", "querés").'
      : resolved.addressForm === 'usted'
        ? 'Trata a la persona de "usted" en todo momento.'
        : 'Trata a la persona de "tú".';

  const origen =
    resolved.addressSource === 'client'
      ? ' Esta persona lo pidió expresamente, así que no cambies de tratamiento.'
      : '';

  return [
    cultural.localToneRules,
    `${trato}${origen}`,
    `No uses: ${cultural.forbiddenSlang}.`,
    'Nunca supongas el origen, la nacionalidad ni la identidad de la persona por su ' +
      'nombre, su acento o su número de teléfono.',
  ].join(' ');
}
