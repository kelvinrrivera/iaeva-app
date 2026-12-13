/**
 * Stripe Client Configuration
 *
 * Pricing model (May 2026):
 *   - NO permanent free plan. Every new shop starts a 14-day trial with full
 *     features of the TEAM plan, no credit card required.
 *   - After the trial they must pick a paid plan (SOLO/TEAM/BUSINESS) or the
 *     account moves to "trial_expired" and WhatsApp dispatch is suspended.
 *   - First-50 founder offer: 50% off for life via a Stripe coupon applied
 *     at the customer level when subscription is created.
 *
 * Precios, límites y funciones de cada plan: lib/billing/plans.ts (fuente única).
 */

import Stripe from 'stripe';

export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || '', {
  apiVersion: '2026-01-28.clover',
  typescript: true,
});

/**
 * Stripe Price IDs (configure in Stripe Dashboard, then expose via env vars).
 *
 * Annual prices = monthly price × 12 × 0.80 (20% off — industry standard).
 * Example for TEAM ($79/mes):
 *   monthly: $79/mo
 *   annual:  $758.40/yr ≈ $63.20/mo equivalent
 */
export const STRIPE_PRICE_IDS = {
  SOLO: process.env.STRIPE_PRICE_SOLO || '',
  TEAM: process.env.STRIPE_PRICE_TEAM || '',
  BUSINESS: process.env.STRIPE_PRICE_BUSINESS || '',
} as const;

export const STRIPE_PRICE_IDS_ANNUAL = {
  SOLO: process.env.STRIPE_PRICE_SOLO_ANNUAL || '',
  TEAM: process.env.STRIPE_PRICE_TEAM_ANNUAL || '',
  BUSINESS: process.env.STRIPE_PRICE_BUSINESS_ANNUAL || '',
} as const;

// Re-export pure pricing helpers from a client-safe module. This keeps server
// code (Stripe SDK) out of the client bundle when components import these.
import type { BillingCycle } from '@/lib/billing/pricing';
export { ANNUAL_DISCOUNT_PCT, getAnnualPrice, getAnnualMonthlyEquivalent } from '@/lib/billing/pricing';
export type { BillingCycle };

/**
 * Founder-program Stripe coupon ID. Apply this coupon to a customer to get
 * the lifetime founder discount. Create the coupon in Stripe Dashboard
 * (50% off, forever, duration: forever).
 */
export const STRIPE_FOUNDER_COUPON_ID = process.env.STRIPE_FOUNDER_COUPON_ID || '';

/**
 * Trial config — applies to every new shop.
 */
/**
 * Días de prueba de una clínica nueva.
 *
 * **Fuente única.** El alta en `app/api/auth/profile/route.ts` tenía el número escrito
 * otra vez; dos copias del mismo dato acaban divergiendo, y aquí la divergencia sería
 * que la landing promete unos días y Stripe cobra a otros.
 */
export { TRIAL_DAYS } from '@/lib/billing/plans';

export { FOUNDER_PROGRAM } from '@/lib/billing/plans';
import { PLAN_CATALOG } from '@/lib/billing/plans';

/**
 * Plan limits enforced server-side. Derivados del catálogo (lib/billing/plans.ts).
 */
export const PLAN_LIMITS = {
  SOLO:     { professionals: PLAN_CATALOG.SOLO.maxProfessionals,     whatsappMessages: PLAN_CATALOG.SOLO.maxWhatsAppMessages,     multiLocation: PLAN_CATALOG.SOLO.multiLocation },
  TEAM:     { professionals: PLAN_CATALOG.TEAM.maxProfessionals,     whatsappMessages: PLAN_CATALOG.TEAM.maxWhatsAppMessages,     multiLocation: PLAN_CATALOG.TEAM.multiLocation },
  BUSINESS: { professionals: PLAN_CATALOG.BUSINESS.maxProfessionals, whatsappMessages: PLAN_CATALOG.BUSINESS.maxWhatsAppMessages, multiLocation: PLAN_CATALOG.BUSINESS.multiLocation },
} as const;

function details(id: 'SOLO' | 'TEAM' | 'BUSINESS') {
  const c = PLAN_CATALOG[id];
  return {
    name: id,
    displayName: c.name,
    price: c.usd,
    currency: 'USD',
    interval: 'month' as const,
    stripePriceId: STRIPE_PRICE_IDS[id],
    popular: !!c.popular,
    tagline: c.tagline,
    features: c.features,
  };
}

/**
 * Plan metadata for UI rendering.
 */
export const PLAN_DETAILS = {
  SOLO: details('SOLO'),
  TEAM: details('TEAM'),
  BUSINESS: details('BUSINESS'),
} as const;

export type PlanName = keyof typeof PLAN_DETAILS;
export const PLAN_NAMES: readonly PlanName[] = ['SOLO', 'TEAM', 'BUSINESS'] as const;

export function getPriceIdForPlan(plan: PlanName, cycle: BillingCycle = 'monthly'): string {
  const map = cycle === 'annual' ? STRIPE_PRICE_IDS_ANNUAL : STRIPE_PRICE_IDS;
  return map[plan] || '';
}

/**
 * Reverse lookup: get plan name + billing cycle from Stripe price_id.
 */
export function getPlanFromPriceId(
  priceId: string,
  /**
   * Metadatos del precio en Stripe. Los precios antiguos (de antes de un cambio de tarifa)
   * ya no están en las variables de entorno, pero las suscripciones que los usan siguen
   * vivas: se identifican por `metadata.plan` y `metadata.interval` (`month` | `year`),
   * que llevan todos los precios de IAEVA en Stripe.
   */
  metadata?: Record<string, string> | null,
): { plan: PlanName; cycle: BillingCycle } | null {
  for (const plan of PLAN_NAMES) {
    if (STRIPE_PRICE_IDS[plan] && STRIPE_PRICE_IDS[plan] === priceId) {
      return { plan, cycle: 'monthly' };
    }
    if (STRIPE_PRICE_IDS_ANNUAL[plan] && STRIPE_PRICE_IDS_ANNUAL[plan] === priceId) {
      return { plan, cycle: 'annual' };
    }
  }
  const metaPlan = metadata?.plan as PlanName | undefined;
  if (metaPlan && (PLAN_NAMES as readonly string[]).includes(metaPlan)) {
    return { plan: metaPlan, cycle: metadata?.interval === 'year' ? 'annual' : 'monthly' };
  }
  return null;
}

/**
 * Apply founder discount to a list price.
 */
export function applyFounderDiscount(price: number, discountPct: number): number {
  if (discountPct <= 0) return price;
  const discounted = price * (1 - discountPct / 100);
  return Math.round(discounted * 100) / 100;
}

/**
 * Validate Stripe webhook signature.
 */
export function constructWebhookEvent(payload: string, signature: string) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    throw new Error('STRIPE_WEBHOOK_SECRET is not set');
  }
  return stripe.webhooks.constructEvent(payload, signature, webhookSecret);
}

/**
 * Format price for display in USD.
 */
export function formatPrice(amount: number, currency: string = 'USD'): string {
  if (amount === 0) return '$0';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}
