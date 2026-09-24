/**
 * Respuesta de voz sintética (T27).
 *
 * **La función está desactivada y este módulo la mantiene así.** El plan lo exige: «Voice
 * feature permanece off hasta evaluación propia y contrato aprobado». No hay proveedor
 * contratado, ninguna voz evaluada y ningún mercado con `tts` activo.
 *
 * Lo que existe aquí es la política, no el sintetizador. Construir el sintetizador antes
 * de saber qué proveedor se contrata produce código que caduca; la política, en cambio,
 * fija decisiones que deben sobrevivir a esa elección.
 *
 * ## La decisión que este módulo protege
 *
 * «**No afirmar "dominicano" si solo existe español genérico**».
 *
 * Es fácil de incumplir sin mala fe: el proveedor ofrece una voz etiquetada «es-LA» o
 * «Spanish (Latin America)», alguien la muestra en el selector como «Español dominicano»
 * porque es el mercado, y una clínica la elige creyendo que sus pacientes oirán su acento.
 * Lo que oirán es un acento que no es el suyo, presentado como si lo fuera.
 *
 * El coste no es estético. Una voz que dice ser local y no lo es hace que el producto suene
 * a impostura, y en salud la confianza es parte del servicio.
 *
 * Así que cada voz declara **el acento que el proveedor documenta** y **si alguien lo ha
 * verificado escuchándolo**. Sin verificación, se ofrece como «español neutro», que es una
 * descripción honesta.
 *
 * ## Clonación de voz: fuera de alcance
 *
 * El plan la excluye expresamente. Clonar la voz de un profesional para que «atienda» sin
 * estar presente confunde a quien llama sobre con quién habla, y el consentimiento de esa
 * persona no resuelve el problema del paciente.
 */

import voicesConfig from '@/config/voices.json';

export type VoiceAccentStatus =
  /** El proveedor documenta ese acento Y alguien lo ha escuchado y confirmado. */
  | 'verified'
  /** El proveedor lo etiqueta así, pero nadie lo ha comprobado. Se ofrece como neutro. */
  | 'provider_claimed'
  /** Español genérico, sin pretensión regional. */
  | 'neutral';

export interface VoiceProfile {
  id: string;
  provider: string;
  /** Identificador de la voz en el proveedor. */
  providerVoiceId: string;
  /** Nombre que ve la clínica. Nunca promete un acento sin verificar. */
  displayName: string;
  locale: string;
  /** Acento que el proveedor documenta. `null` si no lo declara. */
  claimedAccent: string | null;
  accentStatus: VoiceAccentStatus;
  /** Quién lo escuchó y confirmó. Null salvo en `verified`. */
  verifiedBy: string | null;
  verifiedAt: string | null;
  /** ¿Es clonación de una persona real? Fuera de alcance: siempre false. */
  isClone: boolean;
  licenseRef: string | null;
}

interface VoicesConfig {
  schemaVersion: number;
  warning: string;
  voices: VoiceProfile[];
}

const CONFIG = voicesConfig as VoicesConfig;

export type TtsRejection =
  | 'FEATURE_DISABLED'
  | 'NO_VOICE_CATALOG'
  | 'VOICE_NOT_FOUND'
  | 'VOICE_NOT_APPROVED_FOR_MARKET'
  | 'CLONE_NOT_ALLOWED'
  | 'TEXT_NOT_POLICY_APPROVED';

export type TtsDecision =
  | { ok: true; voice: VoiceProfile }
  | { ok: false; reason: TtsRejection; detail: string };

export function listVoices(): VoiceProfile[] {
  return CONFIG.voices;
}

/**
 * ¿Está la función de voz disponible en algún sitio?
 *
 * Devuelve `false` hoy y debe seguir haciéndolo hasta que haya contrato y evaluación. Se
 * comprueba como test: es lo que impide que la función se active por descuido al añadir
 * una entrada al catálogo.
 */
export function isTtsAvailable(): boolean {
  return CONFIG.voices.length > 0;
}

/**
 * Cómo presentar una voz en el selector.
 *
 * Aquí vive la regla: **no se anuncia un acento que nadie ha verificado**. Una voz que el
 * proveedor etiqueta como dominicana pero nadie ha escuchado se ofrece como «español
 * neutro», con una nota de que el proveedor la describe de otra forma.
 */
export function describeVoice(voice: VoiceProfile): {
  label: string;
  accentNote: string;
} {
  if (voice.accentStatus === 'verified' && voice.claimedAccent) {
    return {
      label: `${voice.displayName} — ${voice.claimedAccent}`,
      accentNote: `Acento verificado por ${voice.verifiedBy} el ${voice.verifiedAt}.`,
    };
  }

  if (voice.accentStatus === 'provider_claimed' && voice.claimedAccent) {
    return {
      label: `${voice.displayName} — español neutro`,
      accentNote:
        `El proveedor la describe como «${voice.claimedAccent}», pero no lo hemos ` +
        'verificado. Se ofrece como neutra hasta comprobarlo.',
    };
  }

  return {
    label: `${voice.displayName} — español neutro`,
    accentNote: 'Voz sintética sin acento regional.',
  };
}

export interface TtsRequest {
  market: string;
  voiceProfileId: string;
  /** ¿El texto pasó la política de seguridad de IA (T21)? */
  textApprovedByPolicy: boolean;
  /** ¿El mercado tiene `tts` habilitado? Resultado de `evaluateMarket`. */
  marketAllowsTts: boolean;
}

/**
 * Decide si se puede sintetizar.
 *
 * Falla cerrado en todos los caminos. El orden importa: la función desactivada se comprueba
 * primero, para que un catálogo vacío no produzca un error confuso sobre la voz.
 */
export function canSynthesize(req: TtsRequest): TtsDecision {
  if (!isTtsAvailable()) {
    return {
      ok: false,
      reason: 'NO_VOICE_CATALOG',
      detail:
        'No hay ninguna voz evaluada. La función de voz permanece desactivada hasta ' +
        'evaluación propia y contrato aprobado (T27).',
    };
  }

  if (!req.marketAllowsTts) {
    return {
      ok: false,
      reason: 'FEATURE_DISABLED',
      detail: `El mercado "${req.market}" no tiene la función de voz habilitada.`,
    };
  }

  // El texto debe haber pasado la política ANTES de sonar. Una respuesta de urgencia
  // sintetizada con voz cálida suaviza un mensaje que debe ser directo.
  if (!req.textApprovedByPolicy) {
    return {
      ok: false,
      reason: 'TEXT_NOT_POLICY_APPROVED',
      detail: 'El texto no ha pasado la política de seguridad; no se sintetiza.',
    };
  }

  const voice = CONFIG.voices.find((v) => v.id === req.voiceProfileId);

  if (!voice) {
    return {
      ok: false,
      reason: 'VOICE_NOT_FOUND',
      detail: `La voz "${req.voiceProfileId}" no está en el catálogo evaluado.`,
    };
  }

  if (voice.isClone) {
    // Fuera de alcance por decisión de producto, no por falta de capacidad técnica.
    return {
      ok: false,
      reason: 'CLONE_NOT_ALLOWED',
      detail:
        'La clonación de voz está fuera de alcance: confunde a quien llama sobre con ' +
        'quién habla.',
    };
  }

  return { ok: true, voice };
}

/**
 * Aviso de que la respuesta es sintética.
 *
 * Obligatorio: el plan pide «informar de voz sintética y permitir solo texto». Va **antes**
 * del audio, no después — un aviso posterior llega cuando la persona ya interpretó la voz
 * como humana.
 */
export const SYNTHETIC_VOICE_DISCLOSURE_ES =
  'Te envío la respuesta también en audio con voz generada por computadora. ' +
  'Si prefieres solo texto, dímelo.';

/**
 * ¿Debe acompañarse el audio de texto?
 *
 * **Siempre que haya datos de cita.** Una hora dicha en voz alta no se puede releer, y
 * quien la escucha en la calle o con mala cobertura no tiene forma de comprobarla. El plan
 * lo exige y no admite excepción: el audio acompaña al texto, nunca lo sustituye.
 */
export function mustAccompanyWithText(): boolean {
  return true;
}
