/**
 * Redacción de los emails del motor. La IA solo escribe el párrafo que habla de la clínica,
 * a partir de hechos de su ficha; saludo, propuesta, enlace y pie son fijos. Todo pasa por
 * `violatesClaims`: si la IA insiste en algo prohibido, se usa el texto fijo.
 */

export const FOOTER =
  '—\nEquipo IAEVA · Rivera Digital Media S.R.L., Santo Domingo, República Dominicana.\n' +
  'Te escribimos porque tu clínica publica este email en su web. Si no quieres recibir más mensajes: {unsubscribeUrl}';

export function appointmentWord(country: string): 'cita' | 'turno' | 'hora' {
  const c = country.toUpperCase();
  if (c === 'AR' || c === 'UY' || c === 'PY') return 'turno';
  if (c === 'CL') return 'hora';
  return 'cita';
}

const FORBIDDEN: Array<[RegExp, string]> = [
  [/\bclientes?\b/i, 'clientes inventados'],
  [/casos? de [ée]xito/i, 'casos de éxito'],
  [/garantiz/i, 'garantías'],
  [/\busted(es)?\b/i, 'usted'],
  [/\bhuecos?\b/i, 'hueco'],
  [/\bSMS\b/, 'SMS'],
  [/\bllamadas?\b/i, 'llamadas'],
  [/solo hoy|[úu]ltimas plazas|tiempo limitado|antes de que se acabe|no te lo pierdas/i, 'urgencia inventada'],
];

/** Devuelve el motivo si el texto rompe las reglas de copy; `null` si está bien. */
export function violatesClaims(text: string): string | null {
  for (const m of text.matchAll(/(\d+(?:[.,]\d+)?)\s?%/g)) {
    if (m[1] !== '34') return `cifra sin fuente (${m[0]})`;
  }
  for (const [re, why] of FORBIDDEN) if (re.test(text)) return why;
  return null;
}

type ClinicFacts = {
  id: string; name: string; country: string; city: string; category: string;
  hasWhatsappLink: boolean; hasOnlineBooking: boolean; rating: number | null; reviewCount: number | null;
};

export type ComposeInput = {
  clinic: ClinicFacts;
  step: 1 | 2 | 3;
  variant: { angle: string; subjectTemplate: string };
  signupUrl: string;
  unsubscribeUrl: string;
};

function pitch(angle: string, country: string): string {
  const w = appointmentWord(country);
  const art = w === 'turno' ? 'el' : 'la';
  const pron = w === 'turno' ? 'lo' : 'la';
  switch (angle) {
    case 'recordatorios':
      return `IAEVA recuerda cada ${w} el día antes por WhatsApp y el paciente ${pron} confirma o ${pron} cambia en el mismo chat. En 29 estudios, los recordatorios bajaron las ausencias un 34 % de media (Hasvold y Wootton, 2011).`;
    case 'lista-de-espera':
      return `Cuando alguien cancela, IAEVA ofrece ese horario por WhatsApp a quien esperaba ${art === 'el' ? 'un' : 'una'} ${w} antes, y tu agenda se vuelve a llenar sin que nadie tenga que escribir uno por uno.`;
    default:
      return `IAEVA contesta el WhatsApp de la clínica a cualquier hora, da ${art} ${w} con tu agenda real y te pasa a ti lo que necesita una persona. Tu recepción atiende a quien está en la sala.`;
  }
}

function fallbackParagraph(c: ClinicFacts): string {
  const base = `Vi la ficha de ${c.name} en ${c.city}`;
  if (c.hasWhatsappLink && !c.hasOnlineBooking) {
    return `${base} y que tus pacientes pueden escribirte por WhatsApp, pero no reservar en línea.`;
  }
  return `${base} y quería contarte algo que puede ahorrarle trabajo a tu recepción.`;
}

const OPENINGS: Record<1 | 2 | 3, string> = {
  1: '',
  2: 'Te escribo de nuevo por si el mensaje anterior se perdió.\n\n',
  3: 'Último mensaje sobre esto, prometido.\n\n',
};

function prompt(input: ComposeInput): string {
  const c = input.clinic;
  return [
    'Escribe UN párrafo de 1 o 2 frases, en español, tuteando, para el inicio de un email a una clínica.',
    'Usa solo estos hechos y no inventes nada más: no des cifras, no hables de otros clientes, no prometas resultados, no pongas enlaces.',
    `Hechos: nombre «${c.name}»; ciudad ${c.city}; especialidad ${c.category};`,
    `${c.hasWhatsappLink ? 'su web tiene botón de WhatsApp' : 'su web no muestra WhatsApp'};`,
    `${c.hasOnlineBooking ? 'tiene reserva online' : 'no tiene reserva online'};`,
    c.reviewCount ? `tiene ${c.reviewCount} reseñas en Google.` : '',
    `El email trata de: ${input.variant.angle}. Devuelve solo el párrafo.`,
  ].join(' ');
}

export async function composeEmail(
  input: ComposeInput,
  llm: (prompt: string) => Promise<string>,
): Promise<{ subject: string; text: string }> {
  const { clinic } = input;
  let paragraph = fallbackParagraph(clinic);
  for (let attempt = 0; attempt < 2; attempt++) {
    const draft = await llm(prompt(input)).then((t) => t.trim()).catch(() => '');
    if (!draft) break;
    // El párrafo de la IA tampoco puede traer enlaces: el único enlace es el de la prueba.
    if (!violatesClaims(draft) && !/https?:\/\/|www\./i.test(draft)) {
      paragraph = draft;
      break;
    }
  }

  const link = `${input.signupUrl}?ref=${clinic.id}`;
  const text = [
    `Hola, equipo de ${clinic.name}:`,
    '',
    `${OPENINGS[input.step]}${paragraph}`,
    '',
    pitch(input.variant.angle, clinic.country),
    '',
    `Puedes probarlo 14 días con tu propio WhatsApp: ${link}`,
    '',
    FOOTER.replace('{unsubscribeUrl}', input.unsubscribeUrl),
  ].join('\n');

  const subject = input.variant.subjectTemplate.replace('{clinica}', clinic.name);
  return { subject: input.step === 1 ? subject : `Re: ${subject}`, text };
}
