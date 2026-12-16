/**
 * Webhook de entrada de Resend (`email.received`): respuestas de las clínicas a los emails del
 * motor. Guarda el mensaje, para la secuencia y, según la clase, da de baja o responde en el
 * mismo hilo con el agente.
 */

import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { prisma } from '@/lib/db';
import { prospectLlm } from '@/lib/prospecting/llm';
import { classifyReply, draftReply } from '@/lib/prospecting/reply-agent';
import { suppressClinic } from '@/lib/prospecting/suppression';
import { verifySvix } from '@/lib/prospecting/svix';

export const maxDuration = 60;

const FROM = process.env.PROSPECTING_FROM ?? 'Equipo IAEVA <hola@getiaeva.com>';
const REPLY_TO = process.env.PROSPECTING_REPLY_TO ?? 'respuestas@getiaeva.com';
/** Tope de respuestas del agente por clínica: corta bucles con otros bots. */
const MAX_AGENT_REPLIES = 3;
const FREE_MAIL = /^(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|aol|proton(mail)?|msn|yandex)\./i;

function senderAddress(from: string): string {
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim().toLowerCase();
}

export async function POST(request: NextRequest) {
  const body = await request.text();
  const ok = verifySvix(
    body,
    { id: request.headers.get('svix-id'), timestamp: request.headers.get('svix-timestamp'), signature: request.headers.get('svix-signature') },
    process.env.RESEND_INBOUND_SECRET ?? '',
  );
  if (!ok) return NextResponse.json({ error: 'invalid_signature' }, { status: 401 });

  const event = JSON.parse(body) as { type?: string; data?: { email_id?: string; from?: string } };
  if (event.type !== 'email.received' || !event.data?.email_id) return NextResponse.json({ ok: true, ignored: true });

  const resend = new Resend(process.env.RESEND_API_KEY);
  const { data: email, error } = await resend.emails.receiving.get(event.data.email_id);
  if (error || !email) return NextResponse.json({ ok: false, error: 'fetch_failed' }, { status: 502 });

  const from = senderAddress(email.from);
  const domain = from.split('@')[1] ?? '';
  const clinic = await prisma.prospectClinic.findFirst({
    where: { OR: [{ email: from }, ...(domain && !FREE_MAIL.test(domain) ? [{ emailDomain: domain }, { webDomain: domain }] : [])] },
    orderBy: { updatedAt: 'desc' },
  });
  if (!clinic) return NextResponse.json({ ok: true, ignored: 'unknown_sender' });

  const text = email.text ?? (email.html ?? '').replace(/<[^>]+>/g, ' ');
  let inboundId: string;
  try {
    inboundId = (
      await prisma.prospectMessage.create({
        data: { clinicId: clinic.id, direction: 'IN', subject: email.subject ?? '', body: text.slice(0, 20_000), resendId: email.id, status: 'RECEIVED' },
        select: { id: true },
      })
    ).id;
  } catch (err) {
    // Reintento de Svix con el mismo email: ya está procesado.
    if ((err as { code?: string }).code === 'P2002') return NextResponse.json({ ok: true, duplicate: true });
    throw err;
  }

  const cls = await classifyReply({ text, subject: email.subject ?? '', headers: email.headers ?? {} }, prospectLlm);
  await prisma.prospectMessage.update({ where: { id: inboundId }, data: { classification: cls } });

  if (cls === 'unsubscribe') {
    await suppressClinic(clinic.id, 'respuesta: baja');
    return NextResponse.json({ ok: true, cls });
  }
  if (clinic.status === 'SUPPRESSED') return NextResponse.json({ ok: true, cls, skipped: 'suppressed' });

  // Una clínica que ya está en prueba o pagando no vuelve a la secuencia.
  if (!['TRIAL', 'PAYING'].includes(clinic.status)) {
    await prisma.prospectClinic.update({ where: { id: clinic.id }, data: { status: 'REPLIED', nextSendAt: null } });
  }
  if (cls === 'auto_reply') return NextResponse.json({ ok: true, cls });

  const agentReplies = await prisma.prospectMessage.count({ where: { clinicId: clinic.id, direction: 'OUT', step: null } });
  if (agentReplies >= MAX_AGENT_REPLIES) return NextResponse.json({ ok: true, cls, skipped: 'reply_cap' });

  const reply = await draftReply({ cls, text, clinic, signupUrl: `https://app.iaeva.com/signup?ref=${clinic.id}` }, prospectLlm);
  if (!reply) return NextResponse.json({ ok: true, cls });

  const subject = /^re:/i.test(email.subject ?? '') ? email.subject : `Re: ${email.subject ?? 'IAEVA'}`;
  const { data: sent, error: sendError } = await resend.emails.send({
    from: FROM, replyTo: REPLY_TO, to: from, subject, text: reply,
    headers: { 'In-Reply-To': email.message_id, References: email.message_id },
  });
  await prisma.prospectMessage.create({
    data: {
      clinicId: clinic.id, direction: 'OUT', subject, body: reply, classification: `agent:${cls}`,
      resendId: sent?.id ?? null, status: sendError ? 'FAILED' : 'SENT', sentAt: sendError ? null : new Date(),
    },
  });
  return NextResponse.json({ ok: true, cls, replied: !sendError });
}
