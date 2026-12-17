/**
 * Webhook de entrada de Resend (`email.received`): respuestas de las clínicas a los emails del
 * motor. La lógica está en `lib/prospecting/inbound.ts`; aquí solo firma, E/S y respuesta.
 */

import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { prisma } from '@/lib/db';
import { FOUNDER_PROGRAM } from '@/lib/billing/plans';
import { canRun } from '@/lib/prospecting/control';
import { getControl } from '@/lib/prospecting/control-store';
import { handleInbound, type InboundClinic } from '@/lib/prospecting/inbound';
import { prospectLlm } from '@/lib/prospecting/llm';
import { isFreeMailDomain } from '@/lib/prospecting/policy';
import { suppress, suppressClinic } from '@/lib/prospecting/suppression';
import { verifySvix } from '@/lib/prospecting/svix';
import { replyToFor } from '@/lib/prospecting/send-deps';

export const maxDuration = 60;

const FROM = process.env.PROSPECTING_FROM || 'Equipo IAEVA <hola@getiaeva.com>';
const CLINIC_SELECT = { id: true, name: true, country: true, city: true, email: true, status: true } as const;

export async function POST(request: NextRequest) {
  const body = await request.text();
  const ok = verifySvix(
    body,
    { id: request.headers.get('svix-id'), timestamp: request.headers.get('svix-timestamp'), signature: request.headers.get('svix-signature') },
    process.env.RESEND_INBOUND_SECRET ?? '',
  );
  if (!ok) return NextResponse.json({ error: 'invalid_signature' }, { status: 401 });

  const event = JSON.parse(body) as { type?: string; data?: { email_id?: string } };
  if (event.type !== 'email.received' || !event.data?.email_id) return NextResponse.json({ ok: true, ignored: true });

  const resend = new Resend(process.env.RESEND_API_KEY);
  const { data: email, error } = await resend.emails.receiving.get(event.data.email_id);
  if (error || !email) return NextResponse.json({ ok: false, error: 'fetch_failed' }, { status: 502 });

  const result = await handleInbound(
    {
      id: email.id, from: email.from, to: email.to ?? [], subject: email.subject ?? '',
      text: email.text ?? (email.html ?? '').replace(/<[^>]+>/g, ' '),
      headers: email.headers ?? {}, messageId: email.message_id ?? null,
    },
    {
      findClinicById: (id) => prisma.prospectClinic.findUnique({ where: { id }, select: CLINIC_SELECT }) as Promise<InboundClinic | null>,
      findClinicBySender: (address) => {
        const domain = address.split('@')[1] ?? '';
        return prisma.prospectClinic.findFirst({
          where: { OR: [{ email: address }, ...(domain && !isFreeMailDomain(domain) ? [{ emailDomain: domain }, { webDomain: domain }] : [])] },
          orderBy: { updatedAt: 'desc' },
          select: CLINIC_SELECT,
        }) as Promise<InboundClinic | null>;
      },
      saveInbound: async (clinicId, e) => {
        try {
          const m = await prisma.prospectMessage.create({
            data: { clinicId, direction: 'IN', subject: e.subject, body: e.text.slice(0, 20_000), resendId: e.id, status: 'RECEIVED' },
            select: { id: true },
          });
          return { id: m.id, alreadyClassified: false };
        } catch (err) {
          if ((err as { code?: string }).code !== 'P2002') throw err;
          const m = await prisma.prospectMessage.findUniqueOrThrow({ where: { resendId: e.id }, select: { id: true, classification: true } });
          return { id: m.id, alreadyClassified: m.classification !== null, duplicate: true };
        }
      },
      setClassification: async (id, cls) => {
        await prisma.prospectMessage.update({ where: { id }, data: { classification: cls } });
      },
      suppressClinic: async (id) => { await suppressClinic(id, 'respuesta: baja'); },
      suppressEmail: (e) => suppress('EMAIL', e, 'respuesta'),
      markReplied: async (id) => {
        await prisma.prospectClinic.update({ where: { id }, data: { status: 'REPLIED', nextSendAt: null } });
      },
      agentReplies: (clinicId) => prisma.prospectMessage.count({ where: { clinicId, direction: 'OUT', step: null } }),
      llm: prospectLlm,
      agentEnabled: async () => canRun((await getControl()).mode, 'reply'),
      founderSlotsLeft: async () => FOUNDER_PROGRAM.totalSlots - (await prisma.shop.count({ where: { isFounder: true } })),
      sendReply: async (r) => {
        const { data, error: sendError } = await resend.emails.send({
          from: FROM, replyTo: replyToFor(r.clinicId), to: r.to, subject: r.subject, text: r.text,
          headers: {
            // RFC 3834: que otros contestadores automáticos no respondan a esta respuesta.
            'Auto-Submitted': 'auto-replied',
            ...(r.inReplyTo ? { 'In-Reply-To': r.inReplyTo, References: r.inReplyTo } : {}),
          },
        });
        return { ok: !sendError && !!data, id: data?.id ?? null };
      },
      recordReply: async (r) => {
        await prisma.prospectMessage.create({
          data: {
            clinicId: r.clinicId, direction: 'OUT', subject: r.subject, body: r.text, classification: `agent:${r.cls}`,
            resendId: r.resendId, status: r.ok ? 'SENT' : 'FAILED', sentAt: r.ok ? new Date() : null,
          },
        });
      },
    },
  );
  return NextResponse.json({ ok: true, ...result });
}
