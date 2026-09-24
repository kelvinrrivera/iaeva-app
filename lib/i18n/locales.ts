/**
 * Registro de idiomas habilitados (T24).
 *
 * La regla que el plan subraya y que este módulo hace cumplir: **la existencia de un
 * fichero de traducción no habilita su idioma.**
 *
 * Suena obvio hasta que ocurre. Alguien añade `messages/pt.json` con una traducción
 * automática para probar, y el selector de idioma lo ofrece. A partir de ahí una clínica
 * brasileña elige portugués y sus pacientes reciben mensajes de salud con errores que nadie
 * revisó — y el aviso legal, que es lo que menos margen tiene, sale traducido por una
 * máquina.
 *
 * Así que habilitar un idioma exige tres cosas separadas:
 *
 *  1. **Traducción de interfaz revisada** por alguien que hable el idioma;
 *  2. **Avisos legales con traducción aprobada** — no la misma persona necesariamente: un
 *     aviso de privacidad mal traducido es un problema distinto de un botón mal traducido;
 *  3. **Mercado abierto** que lo necesite.
 *
 * Sin las tres, el idioma no se ofrece. Y la tercera importa: traducir a un idioma cuyo
 * mercado está cerrado es trabajo que caduca antes de usarse.
 *
 * ## Sobre idiomas cooficiales e indígenas
 *
 * El plan es explícito: «se habilitan por dataset y revisor, **no por bandera nacional**».
 * Que un país tenga un idioma cooficial no significa que tengamos con qué atender en él.
 * Anunciarlo sin traducción revisada es peor que no ofrecerlo: promete una atención que no
 * existe.
 */

export type LocaleCode =
  | 'es'      // castellano — idioma base
  | 'es-DO'   // variante dominicana
  | 'en'
  | 'pt'
  | 'pt-BR'
  | 'fr'
  | 'ht'      // criollo haitiano
  | 'nl'
  | 'pap';    // papiamento

export interface LocaleRecord {
  code: LocaleCode;
  name: string;
  /** Nombre en el propio idioma, para el selector. */
  nativeName: string;
  /** ¿La interfaz está traducida y revisada por un hablante? */
  uiReviewed: boolean;
  /** ¿Los avisos legales tienen traducción aprobada? */
  legalNoticesApproved: boolean;
  /** Quién revisó. Null mientras no haya revisión. */
  reviewedBy: string | null;
  reviewedAt: string | null;
  notes: string;
}

/**
 * Catálogo. Hoy solo el castellano está listo.
 *
 * Los demás figuran para que el trabajo pendiente sea visible —y para que nadie los añada
 * a mano en un selector creyendo que basta con tener el JSON.
 */
const LOCALES: ReadonlyArray<LocaleRecord> = [
  {
    code: 'es',
    name: 'Español',
    nativeName: 'Español',
    uiReviewed: true,
    legalNoticesApproved: true,
    reviewedBy: 'Idioma base del producto',
    reviewedAt: '2026-09-23',
    notes: 'Idioma en el que se escribió el producto. No es una traducción.',
  },
  {
    code: 'es-DO',
    name: 'Español (República Dominicana)',
    nativeName: 'Español (RD)',
    uiReviewed: true,
    legalNoticesApproved: true,
    reviewedBy: 'Idioma base del producto',
    reviewedAt: '2026-09-23',
    notes:
      'Variante del idioma base. La diferencia con `es` es de tono y vocabulario local, ' +
      'no de traducción: se gestiona en lib/whatsapp/jerga-defaults.ts.',
  },
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    uiReviewed: false,
    legalNoticesApproved: false,
    reviewedBy: null,
    reviewedAt: null,
    notes: 'Sin traducir. Necesario para Puerto Rico y clientela internacional.',
  },
  {
    code: 'pt-BR',
    name: 'Português (Brasil)',
    nativeName: 'Português (Brasil)',
    uiReviewed: false,
    legalNoticesApproved: false,
    reviewedBy: null,
    reviewedAt: null,
    notes: 'Sin traducir. Brasil tiene además su propia ley (LGPD) y su propio dossier.',
  },
  {
    code: 'ht',
    name: 'Criollo haitiano',
    nativeName: 'Kreyòl ayisyen',
    uiReviewed: false,
    legalNoticesApproved: false,
    reviewedBy: null,
    reviewedAt: null,
    notes:
      'Relevante en RD por población haitiana. Se habilita por revisor hablante, no por ' +
      'proximidad geográfica: una traducción automática al criollo es especialmente ' +
      'propensa a errores que un hablante detecta de inmediato.',
  },
];

export function listLocales(): ReadonlyArray<LocaleRecord> {
  return LOCALES;
}

export function getLocale(code: string): LocaleRecord | null {
  return LOCALES.find((l) => l.code === code) ?? null;
}

/**
 * Idiomas que se pueden ofrecer en el selector.
 *
 * Exige **ambas** revisiones. Un idioma con la interfaz traducida pero los avisos legales
 * sin aprobar no se ofrece: el alta de una clínica pasa por aceptar esos avisos, y
 * aceptarlos en un idioma que no se entiende no es aceptarlos.
 */
export function enabledLocales(): LocaleRecord[] {
  return LOCALES.filter((l) => l.uiReviewed && l.legalNoticesApproved);
}

export function isLocaleEnabled(code: string): boolean {
  const locale = getLocale(code);
  return locale !== null && locale.uiReviewed && locale.legalNoticesApproved;
}

/**
 * Resuelve el idioma a usar.
 *
 * Cae al castellano ante cualquier código no habilitado. **No se degrada al idioma base
 * más cercano**: alguien que pide `pt-BR` y recibe `es` lo nota inmediatamente y puede
 * pedir ayuda; si recibiera un portugués a medias, podría no darse cuenta de que está
 * leyendo algo mal traducido.
 */
export function resolveLocale(requested: string | null | undefined): LocaleCode {
  if (!requested) return 'es';
  if (isLocaleEnabled(requested)) return requested as LocaleCode;
  return 'es';
}

/**
 * Idiomas pendientes de trabajo, con qué falta en cada uno.
 *
 * Para que «falta traducir» sea una lista concreta y no una intención.
 */
export function pendingLocales(): Array<{ code: LocaleCode; missing: string[] }> {
  return LOCALES.filter((l) => !l.uiReviewed || !l.legalNoticesApproved).map((l) => ({
    code: l.code,
    missing: [
      ...(l.uiReviewed ? [] : ['traducción de interfaz revisada']),
      ...(l.legalNoticesApproved ? [] : ['avisos legales aprobados']),
    ],
  }));
}

/**
 * ¿Puede darse de alta una clínica en este idioma?
 *
 * El plan lo exige: «avisos legales sin traducción aprobada **bloquean el alta
 * correspondiente**». Se separa de `isLocaleEnabled` porque son preguntas distintas:
 * navegar en un idioma y contratar en ese idioma no tienen el mismo requisito.
 */
export function canOnboardInLocale(code: string): boolean {
  const locale = getLocale(code);
  return locale !== null && locale.legalNoticesApproved;
}
