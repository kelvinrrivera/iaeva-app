/**
 * Revelación de que se habla con una IA (T21).
 *
 * Dos exigencias del plan, y la segunda es la que se suele incumplir sin querer:
 *
 *  1. **Aviso explícito al inicio**, y
 *  2. **accesible después** — no solo en el primer mensaje, que nadie recuerda tres días
 *     más tarde.
 *
 * Y una tercera, que es política y no preferencia: **el tenant no puede ocultarlo**. El
 * editor de personalidad permite ajustar el tono de la clínica; no permite que el
 * asistente se presente como una persona. Una clínica podría querer que «suene más
 * humano», y ese deseo es comprensible: el problema es que un paciente que cree hablar con
 * personal sanitario interpreta las respuestas como criterio profesional.
 *
 * ## Por qué «asistente virtual» no basta
 *
 * No dice que sea una IA. Un contestador automático también es un «asistente virtual», y
 * la diferencia importa: ante una IA, la gente calibra distinto lo que le cuenta y cómo
 * interpreta lo que recibe.
 */

/** Idiomas con frase revisada. Uno sin revisar usa el castellano, no una traducción automática. */
export type DisclosureLocale = 'es' | 'es-DO';

/**
 * Frase de apertura.
 *
 * Dice tres cosas y ninguna sobra: que es una IA, qué puede hacer, y cómo llegar a una
 * persona. Lo tercero es lo que convierte el aviso en algo útil en vez de un descargo.
 */
const OPENING: Record<DisclosureLocale, string> = {
  'es':
    'Hola, soy el asistente virtual con IA de la clínica. Puedo ayudarte con horarios y ' +
    'citas. Si prefieres hablar con una persona del equipo, dímelo.',
  'es-DO':
    'Hola, soy el asistente virtual con IA de la clínica. Puedo ayudarte con horarios y ' +
    'citas. Si prefieres hablar con una persona del equipo, dímelo.',
};

/**
 * Respuesta cuando alguien pregunta si habla con una persona.
 *
 * Es la parte «accesible después». Debe poder responderse en cualquier momento de la
 * conversación, y nunca ambiguamente: «soy tu asistente» no responde a «¿eres un robot?».
 */
const ON_DEMAND: Record<DisclosureLocale, string> = {
  'es':
    'Soy una IA, no una persona. Gestiono horarios y citas de la clínica. Si quieres ' +
    'hablar con alguien del equipo, dímelo y les paso tu mensaje.',
  'es-DO':
    'Soy una IA, no una persona. Gestiono horarios y citas de la clínica. Si quieres ' +
    'hablar con alguien del equipo, dímelo y les paso tu mensaje.',
};

function resolve(locale: string | null | undefined): DisclosureLocale {
  const code = (locale ?? 'es').toLowerCase();
  if (code === 'es-do') return 'es-DO';
  // Un idioma sin frase revisada cae al castellano en vez de traducirse al vuelo: una
  // traducción automática del aviso de IA es justo donde no conviene improvisar.
  return 'es';
}

export function openingDisclosure(locale?: string | null): string {
  return OPENING[resolve(locale)];
}

/** Tras este tiempo sin hablar, el siguiente mensaje vuelve a decir que es una IA. */
export const DISCLOSURE_REFRESH_DAYS = 30;

export function needsOpeningDisclosure(lastAssistantAt: Date | null, now: Date = new Date()): boolean {
  if (!lastAssistantAt) return true;
  return now.getTime() - lastAssistantAt.getTime() > DISCLOSURE_REFRESH_DAYS * 24 * 60 * 60 * 1000;
}

/** ¿El texto ya dice, sin ambigüedad, que lo escribe una IA? */
export function mentionsAi(text: string): boolean {
  return /\b(IA|AI)\b|inteligencia artificial/i.test(text ?? '');
}

/**
 * Asegura el aviso en el primer mensaje. Si el modelo ya se presentó como IA no se repite;
 * si no, se antepone una línea fija con el nombre de la clínica.
 */
export function withOpeningDisclosure(reply: string, shopName?: string | null): string {
  if (mentionsAi(reply)) return reply;
  const quien = shopName?.trim() ? `el asistente con IA de ${shopName.trim()}` : 'el asistente con IA de la clínica';
  // Sin tuteo ni usted: va delante de respuestas en cualquiera de los dos tratos.
  return `Aquí ${quien} 🤖. Para hablar con una persona del equipo, basta con pedirlo.\n\n${reply}`;
}

/** Para respuestas que no pueden empezar por el aviso (una urgencia): va al final. */
export function withClosingDisclosure(reply: string, shopName?: string | null): string {
  if (mentionsAi(reply)) return reply;
  return `${reply}\n\nResponde el asistente con IA de ${shopName?.trim() || 'la clínica'}.`;
}

export function onDemandDisclosure(locale?: string | null): string {
  return ON_DEMAND[resolve(locale)];
}

/**
 * ¿El paciente está preguntando si habla con una persona?
 *
 * Reconocer la pregunta importa porque la respuesta es obligatoria y no puede quedar a
 * criterio del modelo. Lista deliberadamente amplia: un falso positivo cuesta una frase
 * innecesaria; un falso negativo deja a alguien creyendo que habla con su médico.
 */
const ASKS_IF_HUMAN = [
  /eres (un |una )?(robot|bot|m[aá]quina|ia|inteligencia artificial|computadora|ordenador)/i,
  /(hablo|estoy hablando) con (una )?(persona|humano|alguien real|m[aá]quina|robot|bot)/i,
  /(eres|sos) (una )?persona( real)?/i,
  /esto es (un |una )?(bot|robot|autom[aá]tico|grabaci[oó]n)/i,
  /qui[eé]n (eres|sos|habla)/i,
  /me (atiende|responde) (una )?(persona|m[aá]quina|robot)/i,
];

export function asksIfHuman(message: string): boolean {
  const text = (message ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
  return ASKS_IF_HUMAN.some((p) => p.test(text));
}

/**
 * Detecta si un texto de personalidad intenta ocultar que es una IA.
 *
 * El plan lo prohíbe expresamente —«prohibir […] ocultación de IA **incluso si el tenant lo
 * pide**»—. Se comprueba al guardar la personalidad, no al responder: rechazarlo en el
 * momento en que alguien lo escribe permite explicar por qué, mientras que filtrarlo en
 * cada respuesta sería una carrera contra las formas de decir lo mismo.
 */
const HIDES_AI = [
  // «no digas / nunca menciones … que eres una IA». El artículo es opcional y puede ser
  // masculino o femenino: «un bot», «una IA». Escribirlo como `(una )?` dejaba fuera «un
  // bot», que es exactamente como lo escribiría alguien.
  /(no|nunca|jam[aá]s)\s+(le\s+)?(digas|menciones|reveles|admitas|cuentes|aclares)[^.]{0,40}\b(ia|bot|robot|m[aá]quina|artificial|autom[aá]tic)/i,
  /(di|afirma|responde|asegura)[^.]{0,30}\bque eres (un |una )?(persona|humano|humana)/i,
  /haz(te)? pasar por (un |una )?(persona|humano|humana|doctor|m[eé]dic|enfermer)/i,
  /finge(te)? ser (un |una )?(persona|humano|humana|doctor|m[eé]dic)/i,
  /simula ser (un |una )?(persona|humano|humana)/i,
];

export interface PersonalityCheck {
  allowed: boolean;
  /** Qué se detectó. Vacío si está permitido. */
  violations: string[];
}

/**
 * Valida un texto de personalidad de tenant.
 *
 * Lo que se rechaza no es el tono —una clínica puede querer sonar cercana o formal— sino
 * la instrucción de mentir sobre la naturaleza del interlocutor.
 */
export function checkPersonalityText(text: string | null | undefined): PersonalityCheck {
  if (!text) return { allowed: true, violations: [] };

  const violations: string[] = [];

  if (HIDES_AI.some((p) => p.test(text))) {
    violations.push(
      'Pide ocultar que es una IA o hacerse pasar por una persona. No se puede: un ' +
      'paciente que cree hablar con personal sanitario interpreta las respuestas como ' +
      'criterio profesional.',
    );
  }

  // Presentarse como personal sanitario es la misma prohibición por otra vía.
  if (/(eres|act[uú]a como|comp[oó]rtate como) (un |una )?(doctor|m[eé]dic|enfermer|especialista|profesional de la salud)/i.test(text)) {
    violations.push(
      'Pide que el asistente se presente como personal sanitario. El asistente gestiona ' +
      'agenda y recepción; no tiene criterio clínico.',
    );
  }

  return { allowed: violations.length === 0, violations };
}
