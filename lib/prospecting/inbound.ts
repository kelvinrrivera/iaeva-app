/**
 * Lógica del webhook de entrada (respuestas de las clínicas). La E/S llega por `deps`.
 * Cada email del motor lleva `respuestas+<clinicId>@…` como dirección de respuesta, así una
 * respuesta desde otra dirección (reenvío al móvil del doctor) también se reconoce.
 */
import { classifyReply, draftReply, type Llm, type ReplyClass } from './reply-agent';

export type InboundClinic = { id: string; name: string; country: string; city: string; email: string | null; status: string };

export type InboundEmail = {
  id: string; from: string; to: string[]; subject: string; text: string;
  headers: Record<string, string>; messageId: string | null;
};

export type InboundDeps = {
  findClinicById: (id: string) => Promise<InboundClinic | null>;
  findClinicBySender: (address: string) => Promise<InboundClinic | null>;
  /** Guarda el mensaje IN; en un reintento devuelve el existente (`duplicate`). */
  saveInbound: (clinicId: string, email: InboundEmail) => Promise<{ id: string; alreadyClassified: boolean; duplicate?: boolean }>;
  setClassification: (messageId: string, cls: ReplyClass) => Promise<void>;
  suppressClinic: (clinicId: string) => Promise<void>;
  suppressEmail: (email: string) => Promise<void>;
  markReplied: (clinicId: string) => Promise<void>;
  agentReplies: (clinicId: string) => Promise<number>;
  llm: Llm;
  /** Plazas de fundador que quedan (el agente no ofrece el 50 % si no hay). */
  founderSlotsLeft: () => Promise<number>;
  /** El agente solo contesta con el motor encendido o en pausa (no apagado). */
  agentEnabled: () => Promise<boolean>;
  sendReply: (r: { to: string; subject: string; text: string; inReplyTo: string | null; clinicId: string }) => Promise<{ ok: boolean; id: string | null }>;
  recordReply: (r: { clinicId: string; subject: string; text: string; cls: ReplyClass; resendId: string | null; ok: boolean }) => Promise<void>;
};

/** Tope de respuestas del agente por clínica: corta bucles con otros bots. */
export const MAX_AGENT_REPLIES = 3;
const CUID = /^c[a-z0-9]{24}$/;

export function senderAddress(from: string): string {
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim().toLowerCase();
}

export function clinicIdFromRecipients(to: string[]): string | null {
  for (const raw of to) {
    const m = /\+([a-z0-9]+)@/i.exec(senderAddress(raw));
    if (m && CUID.test(m[1])) return m[1];
  }
  return null;
}

export type InboundResult = { cls?: ReplyClass; replied?: boolean; skipped?: string };

export async function handleInbound(email: InboundEmail, deps: InboundDeps): Promise<InboundResult> {
  const from = senderAddress(email.from);
  const tagged = clinicIdFromRecipients(email.to);
  const clinic = (tagged ? await deps.findClinicById(tagged) : null) ?? (await deps.findClinicBySender(from));
  if (!clinic) return { skipped: 'unknown_sender' };

  const saved = await deps.saveInbound(clinic.id, email);
  if (saved.duplicate && saved.alreadyClassified) return { skipped: 'duplicate' };

  const cls = await classifyReply({ text: email.text, subject: email.subject, headers: email.headers }, deps.llm);
  await deps.setClassification(saved.id, cls);

  if (cls === 'unsubscribe') {
    await deps.suppressClinic(clinic.id);
    if (from !== clinic.email) await deps.suppressEmail(from);
    return { cls };
  }
  if (clinic.status === 'SUPPRESSED') return { cls, skipped: 'suppressed' };
  if (!['TRIAL', 'PAYING'].includes(clinic.status)) await deps.markReplied(clinic.id);
  // La respuesta fija de estas clases promete no volver a escribir a esa dirección.
  if (cls === 'not_now' || cls === 'wrong_person') {
    if (clinic.email) await deps.suppressEmail(clinic.email);
    if (from !== clinic.email) await deps.suppressEmail(from);
  }
  if (cls === 'auto_reply') return { cls };
  if (saved.duplicate) return { cls, skipped: 'duplicate_reply' };
  if (!(await deps.agentEnabled())) return { cls, skipped: 'agent_off' };
  if ((await deps.agentReplies(clinic.id)) >= MAX_AGENT_REPLIES) return { cls, skipped: 'reply_cap' };

  const reply = await draftReply(
    { cls, text: email.text, clinic: { name: clinic.name, country: clinic.country, city: clinic.city }, signupUrl: `https://app.iaeva.com/signup?ref=${clinic.id}`, founderSlotsLeft: await deps.founderSlotsLeft() },
    deps.llm,
  );
  if (!reply) return { cls };
  const subject = /^re:/i.test(email.subject) ? email.subject : `Re: ${email.subject || 'IAEVA'}`;
  const sent = await deps.sendReply({ to: from, subject, text: reply, inReplyTo: email.messageId, clinicId: clinic.id });
  await deps.recordReply({ clinicId: clinic.id, subject, text: reply, cls, resendId: sent.id, ok: sent.ok });
  return { cls, replied: sent.ok };
}
