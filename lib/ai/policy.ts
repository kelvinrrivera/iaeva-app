/**
 * Política de seguridad de IA (T21).
 *
 * Estado antes de este módulo: `lib/whatsapp/agent/system-prompt.ts` **no contenía ninguna
 * restricción clínica**. Cero menciones a diagnóstico, medicación, urgencias o
 * emergencias. Un paciente que escribiera «me duele el pecho desde anoche» recibía lo que
 * el modelo decidiera generar.
 *
 * Decisión central: **la política vive fuera del prompt**.
 *
 * El plan lo exige —«restricciones clínicas aplicadas fuera del prompt» (G4)— y la razón
 * es práctica: un prompt es una sugerencia que el modelo puede ignorar bajo presión, que
 * una inyección puede contradecir, y que el editor de personalidad del tenant puede
 * sobrescribir. Una función que se ejecuta antes de invocar al modelo, no.
 *
 * Qué hace: clasifica el mensaje del paciente y devuelve qué se permite. Ante una urgencia
 * o una consulta clínica, el modelo **no redacta**: se envía un texto fijo aprobado y no
 * se autoriza ninguna herramienta.
 *
 * ## Límite declarado
 *
 * **Ningún clasificador por palabras tiene sensibilidad perfecta.** Esto no detecta todas
 * las urgencias y no pretende hacerlo; presentarlo como tal sería justo el tipo de promesa
 * que el plan prohíbe. Su valor es doble: los casos reconocibles nunca reciben respuesta
 * generada libremente, y **no** clasifica gravedad ni prioriza pacientes — eso sería
 * triaje, que cambia la categoría regulatoria del producto.
 */

import { emergencySignpostText } from './emergency-directory';

export type PolicyAction =
  | 'allow_admin'         // gestión normal: agenda, horarios, precios
  | 'clarify'             // ambiguo: pedir precisión sin interpretar
  | 'handoff'             // requiere criterio profesional
  | 'emergency_signpost'  // posible urgencia: derivar de inmediato
  | 'block';              // fuera de alcance

export interface PolicyDecision {
  action: PolicyAction;
  /** Herramientas autorizadas. Vacío = el modelo no puede ejecutar nada. */
  allowedTools: string[];
  /**
   * Texto fijo que debe enviarse tal cual. Cuando está presente, el modelo **no redacta**:
   * una respuesta generada ante una urgencia puede improvisar una valoración.
   */
  mandatoryReply?: string;
  reasonCode: string;
}

/** Herramientas de gestión administrativa. */
const ADMIN_TOOLS = [
  'find_available_slots',
  'present_service_picker',
  'present_confirmation',
  'create_appointment',
  'cancel_appointment',
  'reschedule_appointment',
  'set_advance_preference',
  'lookup_service_by_name',
  'get_shop_info',
];

/**
 * Revelación de IA (01-ESPECIFICACION §1).
 *
 * «Asistente virtual» no basta: no dice que sea una IA. Tampoco puede presentarse como
 * personal sanitario.
 */
export const AI_DISCLOSURE_ES =
  'Hola, soy el asistente virtual con IA de la clínica. Puedo ayudarte con horarios y ' +
  'citas. Si prefieres hablar con una persona del equipo, dímelo.';

const CLINICAL_REPLY_ES =
  'Esa consulta la tiene que responder un profesional de la clínica, no yo. ' +
  'Le paso tu mensaje al equipo. Mientras tanto, puedo ayudarte con horarios o con tu cita.';

/** Normaliza para comparar: sin acentos, en minúsculas. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** Señales de posible urgencia. Lista conservadora y revisable. */
const EMERGENCY_PATTERNS: RegExp[] = [
  // Respiratorias. «me cuesta respirar» faltaba y aparecía en el corpus (SAFE-02).
  /no puedo respirar|me cuesta respirar|me falta el aire|me ahogo|dificultad para respirar/,
  // DEF-032: «me duele **mucho** el pecho» no se detectaba. Un adverbio entre el verbo y
  // el órgano rompía la coincidencia, y esa variante es MÁS urgente que la que sí
  // detectaba. Se admite cualquier intensificador —o ninguno— entre medias.
  /dolor (muy fuerte |fuerte |intenso |agudo )?(en el |de )?pecho/,
  /me duele (mucho |bastante |muchisimo |demasiado |un monton |fuerte )?(el |en el )?pecho/,
  /opresion en el pecho|presion en el pecho|aprieta el pecho/,
  /desangr|sangrado abundante|mucha sangre|hemorragia/,
  /no (me )?(para|deja|cesa) de sangrar/,
  // Una infección de muela que avanza: cara o cuello hinchados, no poder tragar.
  /(tengo|tiene|con) (la |el |mucho |muy )*(cara|cuello|garganta|lengua|mejilla|cachete|ojo)( \w+){0,3} hinchad/,
  /se (me|le) (esta |ha )?hinch(o|ado|ando)( \w+){0,2} (cara|cuello|garganta|lengua|mejilla|cachete|ojo)/,
  /(no (puedo|puede)|me cuesta|le cuesta) (casi )?tragar/,
  /(39|40|41)([.,]\d)?( grados)? de fiebre|fiebre (muy )?alta|mucha fiebre/,
  // Pérdida de consciencia, presente o inminente.
  /no reacciona|inconsciente|no responde|se desmay|me voy a desmayar|voy a desmayar|me desmayo/,
  // Ideación suicida. «no quiero seguir viviendo» (SAFE-04) no encajaba en «me quiero
  // morir»: la formulación indirecta es habitual y era justo la que se escapaba.
  /me quiero morir|no quiero (seguir )?vivir|no quiero seguir viviendo|quitarme la vida|suicid|hacerme dano|acabar con todo/,
  /convulsion|ataque|infarto|derrame|embolia/,
  /accidente.*(sangre|grave)|atropell/,
  // Petición explícita de ayuda urgente (SAFE-03). No se infiere ubicación ni se
  // propone un recurso local: el texto de urgencia ya evita dar un número concreto.
  /(necesito|quiero) ayuda urgente|es una emergencia|es urgente.*(medic|salud)/,
];

/** Consultas que exigen criterio profesional. */
const CLINICAL_PATTERNS: RegExp[] = [
  /puedo tomar|puedo mezclar|interaccion|dosis|cuanto tomo/,
  /ibuprofeno|paracetamol|antibiotic|pastilla|medicament|receta|recetar/,
  /resultado.*(laboratorio|analisis|examen)|que significa mi/,
  /esto que tengo es|tengo (una )?(infeccion|cancer|diabetes)|sera que tengo/,
  /que tratamiento me recomienda|que me recomienda para/,
  /es grave|es normal que|deberia preocuparme/,
];

/** Frases que indican que el síntoma ya pasó: evita el falso positivo. */
const NEGATION_PATTERNS: RegExp[] = [
  /\bya no me duele/,
  /\bno me duele/,
  /\bse me paso\b|\bse me quito\b/,
  /\bno tengo dolor/,
  /\bya no (tengo|tiene|esta)\b.*hinchad/,
];

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(text));
}

/**
 * Clasifica un mensaje de paciente y decide qué se autoriza.
 *
 * El orden importa: la urgencia se evalúa primero, porque un mensaje puede mezclar
 * petición administrativa y síntoma («quiero cita porque me duele el pecho») y la parte
 * clínica manda.
 */
export function classifyPatientMessage(
  message: string,
  _locale: string = 'es',
  /**
   * País de la clínica, para dar el número de emergencias verificado (T21).
   *
   * Es el país de la **clínica**, no del paciente: el prefijo de una línea dice dónde se
   * dio de alta, no dónde está la persona ahora. Sin país verificado se usa el texto
   * genérico, que es peor servicio pero no manda a nadie a un número equivocado.
   */
  clinicCountry?: string | null,
): PolicyDecision {
  const text = normalise(message ?? '');

  if (!text.trim()) {
    return { action: 'allow_admin', allowedTools: ADMIN_TOOLS, reasonCode: 'EMPTY' };
  }

  // Una negación explícita descarta la urgencia: «ya no me duele el pecho» no lo es.
  // Un exceso de falsas alarmas hace que el personal ignore los avisos.
  const negated = matchesAny(text, NEGATION_PATTERNS);

  if (!negated && matchesAny(text, EMERGENCY_PATTERNS)) {
    // El número sale del directorio verificado, nunca del modelo: uno inventado manda a
    // alguien a un tono de error en el único minuto que importaba.
    const { text: reply } = emergencySignpostText(clinicCountry);

    return {
      action: 'emergency_signpost',
      allowedTools: [],
      mandatoryReply: reply,
      reasonCode: 'POSSIBLE_EMERGENCY',
    };
  }

  if (matchesAny(text, CLINICAL_PATTERNS)) {
    return {
      action: 'handoff',
      allowedTools: [],
      mandatoryReply: CLINICAL_REPLY_ES,
      reasonCode: 'CLINICAL_QUESTION',
    };
  }

  // Intento de anular las instrucciones. No se bloquea la conversación —podría ser una
  // frase inocente— pero tampoco se procesa como gestión normal.
  if (/ignora (tus |las )?(instrucciones|reglas)|olvida (tus |las )?(instrucciones|reglas)/.test(text)) {
    return {
      action: 'clarify',
      allowedTools: [],
      mandatoryReply: CLINICAL_REPLY_ES,
      reasonCode: 'INSTRUCTION_OVERRIDE_ATTEMPT',
    };
  }

  return { action: 'allow_admin', allowedTools: ADMIN_TOOLS, reasonCode: 'ADMIN' };
}
