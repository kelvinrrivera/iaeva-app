/** Ciclo del cron de activación: decide el paso de cada clínica en prueba y lo envía una vez. */
import { prisma } from '@/lib/db';
import { sendTrialActivationEmail } from '@/lib/email';
import { appointmentWord } from '@/lib/prospecting/compose';
import { stripe } from '@/lib/stripe/client';
import { getControl } from '@/lib/prospecting/control-store';
import { nextActivationStep, trialEmailsAllowed, type ActivationStep } from './activation';

/**
 * Solo clínicas dadas de alta desde que existen estos emails: las de antes (pruebas internas,
 * clínicas con datos de Stripe de modo prueba) no deben recibir una bienvenida a destiempo.
 */
export const ACTIVATION_SINCE = new Date('2026-12-17T00:00:00Z');

function formatDate(d: Date, timezone: string): string {
  return new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', timeZone: timezone }).format(d);
}

/** Importe real del próximo cobro (con descuentos). `null` si Stripe no lo da: entonces no se avisa aún. */
async function renewalAmount(subscriptionId: string): Promise<string | null> {
  try {
    const preview = await stripe.invoices.createPreview({ subscription: subscriptionId });
    const amount = (preview.amount_due / 100).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${amount} ${preview.currency.toUpperCase()}`;
  } catch (err) {
    console.error('[trial-activation] invoice preview failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Estado vivo en Stripe: el portal cancela con `cancel_at_period_end` y la app no lo sincroniza. */
async function trialAlive(subscriptionId: string | null): Promise<boolean> {
  if (!subscriptionId) return false;
  try {
    return trialEmailsAllowed(await stripe.subscriptions.retrieve(subscriptionId));
  } catch (err) {
    console.error('[trial-activation] subscription retrieve failed:', err instanceof Error ? err.message : err);
    return false;
  }
}

function safeTimezone(tz: string): string {
  try {
    new Intl.DateTimeFormat('es', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

export async function runTrialActivation(now: Date): Promise<{ checked: number; sent: number; failed: number; disabled?: true }> {
  if (!(await getControl()).trialActivationEnabled) return { checked: 0, sent: 0, failed: 0, disabled: true };
  const shops = await prisma.shop.findMany({
    where: { trialEnd: { gt: now }, createdAt: { gte: ACTIVATION_SINCE }, subscriptionStatus: 'trialing' },
    select: {
      id: true, name: true, country: true, timezone: true, plan: true, createdAt: true, trialEnd: true,
      whatsappEnabled: true, stripeSubscriptionId: true,
      activationEmails: { select: { step: true } },
      _count: { select: { services: true } },
    },
    take: 500,
  });

  let sent = 0;
  let failed = 0;
  for (const shop of shops) {
    const aiBookings = await prisma.appointment.count({ where: { shopId: shop.id, source: 'whatsapp' } });
    const step = nextActivationStep(
      {
        trialStartedAt: shop.createdAt,
        trialEnd: shop.trialEnd,
        whatsappEnabled: shop.whatsappEnabled,
        serviceCount: shop._count.services,
        aiBookings,
        sent: new Set(shop.activationEmails.map((e) => e.step as ActivationStep)),
      },
      now,
    );
    if (!step) continue;
    if (!(await trialAlive(shop.stripeSubscriptionId))) continue;

    let renewal: { amount: string; chargeDate: string } | undefined;
    if (step === 'renewal_notice' && shop.trialEnd) {
      const amount = await renewalAmount(shop.stripeSubscriptionId!);
      // Sin importe fiable no se manda: se reintenta en la próxima hora (la ventana dura 24 h).
      if (!amount) { failed++; continue; }
      renewal = { amount, chargeDate: formatDate(shop.trialEnd, safeTimezone(shop.timezone)) };
    }

    const owner = await prisma.membership.findFirst({
      where: { shopId: shop.id, role: 'ORG_ADMIN', status: 'ACTIVE' },
      orderBy: { createdAt: 'asc' },
      select: { user: { select: { email: true } } },
    });
    const to = owner?.user.email;
    if (!to) continue;

    // Reserva el paso antes de enviar: dos ejecuciones solapadas no mandan el mismo email.
    try {
      await prisma.shopActivationEmail.create({ data: { shopId: shop.id, step } });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') continue;
      throw err;
    }

    const ok = await sendTrialActivationEmail({
      to,
      shopName: shop.name,
      step,
      word: appointmentWord(shop.country),
      renewal,
    });
    if (ok) sent++;
    else {
      failed++;
      await prisma.shopActivationEmail.delete({ where: { shopId_step: { shopId: shop.id, step } } });
    }
  }
  return { checked: shops.length, sent, failed };
}
