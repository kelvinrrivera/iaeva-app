/** Dependencias reales del ciclo de envío (Prisma + Resend + OpenAI). */
import { Resend } from 'resend';
import { prisma } from '@/lib/db';
import { autoPause, type ControlState } from './control-store';
import { prospectLlm } from './llm';
import type { SendDeps } from './send';
import { monthSpend } from './spend';
import { loadSuppression } from './suppression';
import { signUnsubscribe } from './unsubscribe-token';
import { SEED_VARIANTS } from './variants';

const FROM = process.env.PROSPECTING_FROM || 'Equipo IAEVA <hola@getiaeva.com>';
const REPLY_TO = process.env.PROSPECTING_REPLY_TO || 'respuestas@getiaeva.com';
/** Tras tantos fallos de envío seguidos en un paso, la clínica sale del motor. */
const MAX_SEND_ATTEMPTS = 3;
const APP_URL = 'https://app.iaeva.com';
const DAY = 86_400_000;

/** `respuestas+<clinicId>@dominio`: la respuesta llega identificada aunque venga de otra dirección. */
export function replyToFor(clinicId: string): string {
  const [local, domain] = REPLY_TO.replace(/^.*<|>.*$/g, '').split('@');
  return `${local}+${clinicId}@${domain}`;
}

export async function ensureVariants(): Promise<void> {
  for (const v of SEED_VARIANTS) {
    await prisma.prospectVariant.upsert({ where: { key: v.key }, create: v, update: {} });
  }
}

export async function realSendDeps(control: ControlState): Promise<SendDeps> {
  await ensureVariants();
  const first = await prisma.prospectMessage.findFirst({
    where: { direction: 'OUT', sentAt: { not: null } },
    orderBy: { sentAt: 'asc' },
    select: { sentAt: true },
  });
  const resend = new Resend(process.env.RESEND_API_KEY);

  return {
    enabledCountries: control.countries,
    budgetUsd: control.monthlyBudgetUsd,
    dailyCapMax: control.dailyCapMax,
    onAutoPause: autoPause,
    startedAt: first?.sentAt ?? new Date(),
    monthSpend,
    last24h: async (now) => {
      const since = new Date(now.getTime() - DAY);
      const rows = await prisma.prospectMessage.groupBy({
        by: ['status'],
        where: { direction: 'OUT', sentAt: { gte: since } },
        _count: { _all: true },
      });
      const n = (s: string) => rows.find((r) => r.status === s)?._count._all ?? 0;
      return { sent: n('SENT') + n('BOUNCED') + n('COMPLAINED'), bounced: n('BOUNCED'), complained: n('COMPLAINED') };
    },
    sentToday: async (now) => {
      const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      return prisma.prospectMessage.count({ where: { direction: 'OUT', sentAt: { gte: start } } });
    },
    due: (now, limit) =>
      prisma.prospectClinic.findMany({
        // Solo lo que de verdad se puede enviar: así las clínicas sin email o de un país apagado
        // no ocupan los puestos del cupo diario.
        where: {
          status: { in: ['QUEUED', 'IN_SEQUENCE'] }, nextSendAt: { lte: now },
          email: { not: null }, country: { in: control.countries },
        },
        orderBy: [{ score: 'desc' }, { discoveredAt: 'asc' }],
        take: limit,
        select: {
          id: true, name: true, country: true, city: true, category: true, email: true, webDomain: true,
          hasWhatsappLink: true, hasOnlineBooking: true, rating: true, reviewCount: true, sequenceStep: true, variantId: true,
        },
      }),
    suppression: loadSuppression,
    variants: () => prisma.prospectVariant.findMany({ where: { active: true } }),
    reserve: async (clinicId, step, variantId) => {
      try {
        const m = await prisma.prospectMessage.create({
          data: { clinicId, direction: 'OUT', step, variantId, subject: '', body: '', status: 'RESERVED' },
          select: { id: true },
        });
        return m.id;
      } catch (err) {
        if ((err as { code?: string }).code !== 'P2002') throw err;
        // Un intento anterior de este paso falló: se recupera de forma atómica (solo un ciclo gana).
        const failed = await prisma.prospectMessage.findFirst({
          where: { clinicId, direction: 'OUT', step, status: 'FAILED' },
          select: { id: true },
        });
        if (!failed) return null;
        const { count } = await prisma.prospectMessage.updateMany({
          where: { id: failed.id, status: 'FAILED' },
          data: { status: 'RESERVED', variantId },
        });
        return count === 1 ? failed.id : null;
      }
    },
    send: async (email) => {
      const { data, error } = await resend.emails.send({
        from: FROM, replyTo: replyToFor(email.clinicId), to: email.to, subject: email.subject, text: email.text, headers: email.headers,
      });
      if (error || !data) throw new Error(error?.message ?? 'Resend sin respuesta');
      return { id: data.id };
    },
    markSent: async (messageId, r) => {
      await prisma.$transaction([
        prisma.prospectMessage.update({
          where: { id: messageId },
          data: { status: 'SENT', resendId: r.resendId, subject: r.subject, body: r.text, sentAt: r.now },
        }),
        prisma.prospectClinic.update({
          where: { id: r.clinic.id },
          data: { sequenceStep: r.step, nextSendAt: r.nextSendAt, status: r.nextSendAt ? 'IN_SEQUENCE' : 'DONE', variantId: r.variantId },
        }),
        prisma.prospectVariant.update({ where: { id: r.variantId }, data: { sends: { increment: 1 } } }),
      ]);
    },
    markFailed: async (messageId, f) => {
      const prev = await prisma.prospectMessage.findUnique({ where: { id: messageId }, select: { classification: true } });
      const attempts = Number(/^fail:(\d+)/.exec(prev?.classification ?? '')?.[1] ?? 0) + 1;
      await prisma.prospectMessage.update({
        where: { id: messageId },
        data: { status: 'FAILED', classification: `fail:${attempts}:${f.error}`.slice(0, 200) },
      });
      await prisma.prospectClinic.update({
        where: { id: f.clinic.id },
        data: attempts >= MAX_SEND_ATTEMPTS ? { status: 'INELIGIBLE', nextSendAt: null } : { nextSendAt: f.retryAt },
      });
    },
    markSuppressed: async (clinic) => {
      await prisma.prospectClinic.update({ where: { id: clinic.id }, data: { status: 'SUPPRESSED', nextSendAt: null } });
    },
    llm: prospectLlm,
    signupUrl: `${APP_URL}/signup`,
    unsubscribeUrl: (id) => `${APP_URL}/api/prospect/unsubscribe?t=${encodeURIComponent(signUnsubscribe(id))}`,
    rand: Math.random,
  };
}
