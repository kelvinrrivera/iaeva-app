/**
 * Agente de respuestas del motor de prospección. Clasifica lo que contesta una clínica y, si
 * procede, redacta la respuesta con la base de conocimiento cerrada (`KNOWLEDGE`). Las reglas
 * van antes que la IA: una respuesta automática nunca se lee como baja, y una baja nunca
 * depende de la IA.
 */
import { PLAN_CATALOG, TRIAL_DAYS } from '@/lib/billing/plans';
import { violatesClaims } from './compose';
import { buildKnowledge } from './knowledge';
import { FOUNDER_PROGRAM } from '@/lib/billing/plans';

export type ReplyClass = 'interested' | 'question' | 'not_now' | 'unsubscribe' | 'wrong_person' | 'auto_reply';
const CLASSES: ReplyClass[] = ['interested', 'question', 'not_now', 'unsubscribe', 'wrong_person', 'auto_reply'];

export type Llm = (prompt: string) => Promise<string>;
export type InboundReply = { text: string; subject: string; headers: Record<string, string> };

export const AI_NOTICE = 'Te responde el asistente con IA de IAEVA.';

/** Texto que escribió la persona: corta en la primera línea de cita del mensaje anterior. */
export function visibleReply(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const cut = lines.findIndex(
    (l) =>
      /^\s*>/.test(l) ||
      /^\s*(El|On|Le)\s.+(escribió|wrote|a écrit)\s*:\s*$/i.test(l) ||
      /^-{2,}\s*(Mensaje original|Original Message)/i.test(l) ||
      /^\s*(De|From):\s/.test(l),
  );
  return (cut === -1 ? lines : lines.slice(0, cut)).join('\n').trim();
}

function header(headers: Record<string, string>, name: string): string {
  const k = Object.keys(headers).find((h) => h.toLowerCase() === name.toLowerCase());
  return k ? String(headers[k]) : '';
}

function isAutoReply(r: InboundReply): boolean {
  const auto = header(r.headers, 'Auto-Submitted').toLowerCase();
  if (auto && auto !== 'no') return true;
  if (header(r.headers, 'X-Autoreply') || header(r.headers, 'X-Autorespond')) return true;
  if (/^(auto_reply|bulk|junk)$/i.test(header(r.headers, 'Precedence'))) return true;
  return /respuesta autom[áa]tica|fuera de (la )?oficina|out of (the )?office|auto(matic)?[- ]?reply|autoreply|r[ée]ponse automatique|absence|vacaciones/i.test(r.subject);
}

/** Contestador sin cabeceras: se mira antes que la baja («está de baja» = de permiso). */
const AUTO_BODY =
  /\b(est(?:á|a|oy|ar[ée]|amos|aremos) de (?:baja|vacaciones|permiso|licencia)|estar[ée] ausente|estaremos ausentes|fuera de (?:la )?oficina|sin acceso al correo|respuesta autom[áa]tica|out of (?:the )?office|r[ée]ponse automatique|este (?:buz[óo]n|correo) no se (?:revisa|atiende))\b/i;

// «baja» sola no basta («¿cuánto baja las ausencias?»): hace falta una forma de pedirla.
const UNSUBSCRIBE =
  /(\bd[aáée](?:me|nos|nme|n) de baja\b|\bdar(?:me|nos)? de baja\b|\bdarse de baja\b|\bla baja\b|^\s*baja\b|\bbaja,? por favor\b|\bquiero (?:la )?baja\b|\bb[óo]rr(?:en|ar|e)me\b|\bb[óo]rrame\b|\belim[íi]n(?:en|ar|e)me\b|\bsaqu(?:en|e)me\b|\bno me escrib(?:an|as)\b|\bno nos escrib(?:an|as)\b|\bdej(?:en|a) de escribir|\bno me interesa\b|\bno nos interesa\b|\bunsubscribe\b|\bstop\b|\bspam\b|\bremove me\b)/i;

export async function classifyReply(reply: InboundReply, llm: Llm): Promise<ReplyClass> {
  if (isAutoReply(reply)) return 'auto_reply';
  const text = visibleReply(reply.text);
  if (AUTO_BODY.test(text)) return 'auto_reply';
  const subject = reply.subject.replace(/^\s*((re|fwd?|rv):\s*)+/i, '');
  if (UNSUBSCRIBE.test(text) || UNSUBSCRIBE.test(subject)) return 'unsubscribe';
  const out = await llm(
    `Clasifica la respuesta de una clínica a un email comercial. Devuelve SOLO una etiqueta: ${CLASSES.join(', ')}.\n` +
      'interested = quiere probar o saber cómo empezar; question = pregunta algo; not_now = ahora no, más adelante; ' +
      'wrong_person = no es la persona indicada o pide escribir a otra; unsubscribe = no quiere más emails.\n\n' +
      `Respuesta:\n"""${text.slice(0, 2000)}"""`,
  ).catch(() => '');
  const label = out.trim().toLowerCase().replace(/[^a-z_]/g, '') as ReplyClass;
  return CLASSES.includes(label) ? label : 'question';
}

/** Reglas de copy de las respuestas: las del motor más el 50 % real del programa de fundadores. */
function replyViolates(text: string, founderSlotsLeft: number): string | null {
  if (/https?:\/\/|www\./i.test(text)) return 'enlace inventado';
  return violatesClaims(founderSlotsLeft > 0 ? text.replace(/\b50\s?%/g, '') : text);
}

function fallback(cls: ReplyClass): string {
  const solo = PLAN_CATALOG.SOLO.usd;
  switch (cls) {
    case 'not_now':
      return 'Entendido, gracias por contestar. No te escribiremos más sobre esto. Si más adelante quieres verlo, el enlace de abajo sigue funcionando.';
    case 'wrong_person':
      return 'Gracias por avisar. Si puedes reenviar este mensaje a quien lleva la agenda o la recepción, te lo agradecemos. No volveremos a escribir a esta dirección.';
    case 'interested':
      return `¡Genial! Puedes crear la cuenta de tu clínica en el enlace de abajo: son ${TRIAL_DAYS} días de prueba y conectas tu WhatsApp en unos minutos.`;
    default:
      return `Los planes empiezan en ${solo} USD al mes y tienes ${TRIAL_DAYS} días de prueba (se pide tarjeta y se cobra al terminar si no cancelas). En el enlace de abajo ves todo y puedes empezar.`;
  }
}

export async function draftReply(
  input: { cls: ReplyClass; text: string; clinic: { name: string; country: string; city: string }; signupUrl: string; founderSlotsLeft?: number },
  llm: Llm,
): Promise<string | null> {
  if (input.cls === 'unsubscribe' || input.cls === 'auto_reply') return null;
  const slots = input.founderSlotsLeft ?? FOUNDER_PROGRAM.totalSlots;
  const prompt =
    'Eres el asistente de IAEVA y respondes por email a una clínica que contestó a nuestro mensaje. ' +
    'Tutea. Máximo 90 palabras. Sin saludo ni firma. Sin enlaces (se añaden después). ' +
    'Usa SOLO los datos de la base de conocimiento; si no está ahí, di que lo consultas con el equipo. ' +
    'No inventes cifras, clientes ni casos. No uses «usted» ni «hueco».\n\n' +
    `BASE DE CONOCIMIENTO\n${buildKnowledge(slots)}\n\n` +
    `Clínica: ${input.clinic.name} (${input.clinic.city}, ${input.clinic.country}). Tipo de respuesta: ${input.cls}.\n` +
    `Lo que escribió:\n"""${visibleReply(input.text).slice(0, 2000)}"""`;

  let body: string | null = null;
  for (let i = 0; i < 2 && !body; i++) {
    const out = (await llm(prompt).catch(() => '')).trim();
    if (out && !replyViolates(out, slots)) body = out;
  }
  return `${AI_NOTICE}\n\n${body ?? fallback(input.cls)}\n\n${input.signupUrl}`;
}
