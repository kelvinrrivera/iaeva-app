/**
 * Política de ingesta de audio (T26).
 *
 * Tres decisiones, cada una contra un fallo concreto que la implementación anterior tenía.
 *
 * ## 1. El idioma no se fija a «es» para todos
 *
 * La llamada pasaba `language: 'es'` siempre. Funciona en RD y falla en cuanto alguien
 * habla criollo, portugués o mezcla idiomas —cosa habitual en la frontera dominico-haitiana
 * y en cualquier clínica con pacientes migrantes—. Forzar el idioma no produce un error
 * visible: produce una transcripción **plausible y equivocada**, que es peor, porque el
 * agente la trata como si fuera lo que la persona dijo.
 *
 * Ahora el idioma sale de la clínica, con detección automática cuando el mercado la
 * justifica.
 *
 * ## 2. La confianza no se inventa
 *
 * El plan lo exige: «tolerar detección insuficiente **sin fingir confianza numérica que el
 * proveedor no entrega**». Si Deepgram no devuelve `confidence`, este módulo devuelve
 * `null` — no `0.5`, no «alta». Un número inventado se propaga a decisiones que lo tratan
 * como medido.
 *
 * ## 3. Los datos críticos se confirman por escrito
 *
 * «Audio de baja calidad no genera una cita por aproximación». Una fecha, una hora o un
 * nombre entendidos a medias producen una cita el día equivocado, y el paciente se entera
 * al llegar. Ante duda: se repite por escrito y se pide confirmación.
 */

/** Tamaño máximo de una nota de voz. WhatsApp permite hasta 16 MB; esto acota antes. */
export const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

/** Duración máxima razonable para una gestión de agenda. */
export const MAX_AUDIO_SECONDS = 300;

/**
 * Formatos admitidos.
 *
 * WhatsApp envía OGG/Opus; los demás aparecen al reenviar desde otra app. Un formato no
 * reconocido **no se intenta igualmente**: el proveedor devolvería basura o un error, y en
 * el primer caso no se distingue de una transcripción real.
 */
export const ALLOWED_AUDIO_TYPES: ReadonlySet<string> = new Set([
  'audio/ogg',
  'audio/opus',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/amr',
  'audio/wav',
  'audio/webm',
]);

export type AudioRejectionReason =
  | 'TOO_LARGE'
  | 'UNSUPPORTED_FORMAT'
  | 'TOO_LONG'
  | 'EMPTY';

export type AudioAcceptance =
  | { ok: true }
  | { ok: false; reason: AudioRejectionReason; detail: string };

/** ¿Se acepta este audio para transcribir? */
export function acceptAudio(input: {
  byteLength: number;
  mimeType: string;
  durationSeconds?: number | null;
}): AudioAcceptance {
  if (input.byteLength <= 0) {
    return { ok: false, reason: 'EMPTY', detail: 'El audio llegó vacío.' };
  }

  if (input.byteLength > MAX_AUDIO_BYTES) {
    return {
      ok: false,
      reason: 'TOO_LARGE',
      detail: `El audio supera ${Math.round(MAX_AUDIO_BYTES / 1024 / 1024)} MB.`,
    };
  }

  // El tipo puede venir con parámetros: `audio/ogg; codecs=opus`.
  const base = input.mimeType.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_TYPES.has(base)) {
    return {
      ok: false,
      reason: 'UNSUPPORTED_FORMAT',
      detail: `Formato no admitido: ${base || '(desconocido)'}.`,
    };
  }

  if (input.durationSeconds != null && input.durationSeconds > MAX_AUDIO_SECONDS) {
    return {
      ok: false,
      reason: 'TOO_LONG',
      detail: `El audio dura más de ${MAX_AUDIO_SECONDS / 60} minutos.`,
    };
  }

  return { ok: true };
}

/**
 * Idioma con el que pedir la transcripción.
 *
 * `null` significa **detección automática**, no «castellano por defecto». La diferencia
 * importa: con `es` forzado, una frase en criollo produce una transcripción castellana
 * inventada; con detección, el proveedor puede decir que no está seguro.
 *
 * Se limita a los idiomas que la clínica declara atender: detección abierta en una clínica
 * que solo habla castellano introduce errores sin ganar nada.
 */
export function transcriptionLanguage(
  clinicLocales: string[] | null | undefined,
): string | null {
  const locales = (clinicLocales ?? []).filter(Boolean);

  // Sin idiomas declarados, el del producto.
  if (locales.length === 0) return 'es';

  // Un solo idioma: se indica, que es más preciso que detectar.
  if (locales.length === 1) return locales[0];

  // Varios: detección automática. Forzar uno de ellos sería elegir por el paciente.
  return null;
}

export interface TranscriptionResult {
  text: string;
  /** Idioma que el proveedor dice haber detectado. `null` si no lo informa. */
  locale: string | null;
  /**
   * Confianza informada por el proveedor, entre 0 y 1.
   *
   * **`null` cuando el proveedor no la entrega.** No se sustituye por un valor medio: un
   * número inventado se propaga a decisiones que lo tratan como medido.
   */
  confidence: number | null;
  /** ¿Hay que confirmar por escrito antes de tocar la agenda? */
  needsConfirmation: boolean;
}

/**
 * Umbral por debajo del cual se confirma por escrito.
 *
 * Conservador a propósito: el coste de confirmar de más es una pregunta; el de confirmar de
 * menos es una cita el día equivocado que el paciente descubre al llegar.
 */
export const CONFIDENCE_THRESHOLD = 0.75;

/**
 * Palabras cuya mala transcripción cambia el sentido por completo.
 *
 * Una negación perdida convierte «no canceles mi cita» en «cancela mi cita». El plan lo
 * señala expresamente, y es el error que más caro sale porque el resultado suena correcto.
 */
const CRITICAL_PATTERNS: RegExp[] = [
  /\bno\b/i,
  /\bnunca\b/i,
  /\btampoco\b/i,
  /\bcancel/i,
  /\banul/i,
  // Fechas y horas: entenderlas a medias produce la cita equivocada.
  /\b\d{1,2}[:.]\d{2}\b/,
  /\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\b/i,
  /\b(hoy|mañana|pasado mañana)\b/i,
  /\b\d{1,2} de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/i,
];

/** ¿El texto contiene algo cuya mala interpretación cambiaría la acción? */
export function containsCriticalData(text: string): boolean {
  return CRITICAL_PATTERNS.some((p) => p.test(text));
}

/**
 * Decide si hace falta confirmación escrita.
 *
 * Tres motivos, cualquiera basta:
 *
 *  - confianza por debajo del umbral;
 *  - **el proveedor no informa confianza** — no saber no es saber que está bien;
 *  - el texto contiene negaciones, fechas u horas.
 */
export function requiresWrittenConfirmation(
  result: Pick<TranscriptionResult, 'text' | 'confidence'>,
): boolean {
  if (result.confidence === null) return true;
  if (result.confidence < CONFIDENCE_THRESHOLD) return true;
  return containsCriticalData(result.text);
}

/**
 * Frase para confirmar lo entendido.
 *
 * Repite el texto **tal cual se transcribió**, sin corregirlo ni interpretarlo: si el
 * sistema entendió mal, la persona tiene que poder verlo. Una paráfrasis «arreglada»
 * esconde justo el error que se quiere detectar.
 */
export function confirmationPrompt(transcript: string): string {
  return (
    `Entendí: «${transcript}». ¿Es correcto? Respóndeme *sí* para continuar, o ` +
    'escríbeme lo que necesitas y lo hacemos por texto.'
  );
}

/** Mensaje cuando el audio no se puede procesar. Nunca culpa a la persona. */
export function rejectionMessage(reason: AudioRejectionReason): string {
  switch (reason) {
    case 'TOO_LARGE':
    case 'TOO_LONG':
      return 'La nota de voz es muy larga para procesarla. ¿Me lo escribes en un mensaje?';
    case 'UNSUPPORTED_FORMAT':
      return 'No pude abrir ese audio. ¿Me lo escribes en un mensaje?';
    case 'EMPTY':
      return 'No me llegó el audio. ¿Lo intentas de nuevo o me lo escribes?';
  }
}
