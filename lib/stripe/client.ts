/**
 * Stripe Client Configuration
 *
 * Modelo de cobro (2026-12-16, decisión de K. Rivera):
 *   - Sin plan gratuito. La prueba dura `TRIAL_DAYS` (14) y empieza al dar la tarjeta en
 *     Stripe Checkout; el día siguiente al final de la prueba Stripe cobra solo.
 *   - Sin tarjeta no hay prueba: la clínica queda en `pending_payment` y el asistente no
 *     responde (lib/billing/access.ts).
 *   - Mensual o anual; el anual son 10 cuotas (2 meses gratis).
 *   - Fundadores: 50 % de por vida con un cupón de Stripe, solo en mensual.
 *
 * Precios, límites y funciones de cada plan: lib/billing/plans.ts (fuente única).
 */

import Stripe from 'stripe';

export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || '', {
  apiVersion: '2026-01-28.clover',
  typescript: true,
});

/**
 * Ids de precio por variable de entorno: **solo respaldo**. La fuente es la `lookup_key`
 * del precio en Stripe (`resolvePriceId`), que crea `scripts/stripe-seed-catalog.ts`.
 * Las variables se quedaban apuntando a precios viejos cada vez que cambiaba la tarifa.
 *
 * Anual = cuota mensual × 10. Ejemplo, Clínica (79 USD/mes): 790 USD/año.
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
export { ANNUAL_FREE_MONTHS, getAnnualPrice, getAnnualMonthlyEquivalent, getAnnualSavings } from '@/lib/billing/pricing';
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

/** `lookup_key` de cada precio en Stripe: `iaeva_team_year`, `iaeva_solo_month`… */
export function priceLookupKey(plan: PlanName, cycle: BillingCycle): string {
  return `iaeva_${plan.toLowerCase()}_${cycle === 'annual' ? 'year' : 'month'}`;
}

/**
 * Precio vigente de un plan y ciclo. Busca por `lookup_key` (la mueve el script del
 * catálogo al precio nuevo cuando cambia la tarifa) y, si Stripe no la tiene, usa la
 * variable de entorno. Devuelve '' si no hay ninguno.
 */
export async function resolvePriceId(plan: PlanName, cycle: BillingCycle = 'monthly'): Promise<string> {
  try {
    const found = await stripe.prices.list({ lookup_keys: [priceLookupKey(plan, cycle)], active: true, limit: 1 });
    if (found.data[0]) return found.data[0].id;
  } catch (e) {
    console.error('[stripe] no se pudo buscar el precio por lookup_key:', (e as Error).message);
  }
  return getPriceIdForPlan(plan, cycle);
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
