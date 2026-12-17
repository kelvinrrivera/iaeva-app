/**
 * Stripe Payment Functions
 *
 * Functions for creating checkout sessions and managing subscriptions.
 *
 * Modelo de cobro (2026-12-16):
 *   - La primera suscripción de una clínica lleva `TRIAL_DAYS` días de prueba. Checkout
 *     pide la tarjeta siempre y Stripe cobra solo al terminar la prueba.
 *   - Fundadores: cupón del 50 % de por vida, aplicado en Checkout (solo mensual).
 */

import { stripe, resolvePriceId, STRIPE_FOUNDER_COUPON_ID, TRIAL_DAYS, type BillingCycle } from './client';
import { prisma } from '@/lib/db';

export interface CreateCheckoutSessionParams {
  shopId: string;
  plan: 'SOLO' | 'TEAM' | 'BUSINESS';
  billingCycle?: BillingCycle;  // 'monthly' (default) or 'annual'
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
  shopName?: string;
}

/**
 * Create a Stripe checkout session for plan upgrade.
 *
 * Automatically applies the founder coupon if the shop is marked as a founder
 * (isFounder=true) and the coupon ID is configured.
 *
 * @param params - Checkout parameters
 * @returns Checkout session URL
 */
/**
 * `managed_payments` existe en la API pero aún no en los tipos del SDK; tipado como `{}`
 * para poder pasarlo sin desactivar la comprobación del resto de parámetros.
 */
/** Moneda de cobro: `eur` si la clínica trabaja en euros; si no, la del precio (USD). */
export function billingCurrencyFor(shopCurrency: string | null | undefined): 'eur' | undefined {
  return shopCurrency?.toUpperCase() === 'EUR' ? 'eur' : undefined;
}

const MANAGED_PAYMENTS_OFF = { managed_payments: { enabled: false } } as Record<never, never>;

export async function createCheckoutSession(params: CreateCheckoutSessionParams): Promise<{
  url: string;
  sessionId: string;
}> {
  const { shopId, plan, billingCycle = 'monthly', successUrl, cancelUrl, customerEmail, shopName } = params;
  const priceId = await resolvePriceId(plan, billingCycle);

  if (!priceId) {
    throw new Error(`No Stripe Price ID configured for plan: ${plan} (${billingCycle})`);
  }

  // Check if this shop qualifies for the founder discount. We don't trust
  // a client-provided flag — we read straight from the DB.
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { currency: true, isFounder: true, founderDiscountPct: true, stripeCustomerId: true, stripeSubscriptionId: true },
  });

  // Los precios llevan también su importe en euros (misma cifra). Una clínica que trabaja
  // en euros (España) paga en EUR; el resto, en la moneda por defecto del precio (USD).
  // Se decide por la moneda de la clínica, la misma que usa la página de planes para
  // mostrar el precio, para que lo mostrado y lo cobrado coincidan.
  const currency = billingCurrencyFor(shop?.currency);

  // El cupón de fundador solo va en mensual. El anual ya regala 2 meses; sumar el 50 %
  // dejaría el año a 5 cuotas, y el 50 % mensual de fundador ya es mejor trato.
  const isFounder = !!shop?.isFounder && (shop.founderDiscountPct ?? 0) > 0;
  const applyCoupon = isFounder && billingCycle === 'monthly' && !!STRIPE_FOUNDER_COUPON_ID;

  // Prueba solo en la primera suscripción. El cliente de Stripe se crea al completar el
  // primer Checkout y se conserva al cancelar (`stripeSubscriptionId` sí se borra), así
  // que una clínica que cancela y vuelve no encadena otra prueba gratis.
  const trialDays = shop && !shop.stripeCustomerId && !shop.stripeSubscriptionId ? TRIAL_DAYS : undefined;

  // Stripe activó Managed Payments por defecto en la cuenta: con él, la sesión exige
  // código fiscal en cada producto y rechaza `payment_method_types`, así que fallaba con
  // 500 y nadie podía pagar. Se desactiva por sesión: IAEVA cobra como vendedor propio.
  // Pasar a Managed Payments (Stripe como vendedor registrado, gestiona impuestos y cobra
  // comisión extra) es una decisión de negocio; si se toma, quitar esta línea y poner el
  // tax_code de SaaS a los productos.
  // Sin `payment_method_types`: Stripe ofrece los métodos activos en la cuenta.
  const session = await stripe.checkout.sessions.create({
    ...MANAGED_PAYMENTS_OFF,
    line_items: [
      {
        price: priceId,
        quantity: 1,
      },
    ],
    mode: 'subscription',
    ...(currency && { currency }),
    // La tarjeta se pide siempre, también con prueba: el cobro al terminarla es automático.
    payment_method_collection: 'always',
    success_url: successUrl,
    cancel_url: cancelUrl,
    ...(customerEmail && { customer_email: customerEmail }),
    client_reference_id: shopId,
    // Apply founder coupon if applicable. NOTE: Stripe checkout sessions
    // accept either `discounts` OR `allow_promotion_codes`, not both. We
    // pre-apply our specific coupon so the discount is irrevocable from
    // the customer's side.
    ...(applyCoupon && {
      discounts: [{ coupon: STRIPE_FOUNDER_COUPON_ID }],
    }),
    metadata: {
      shopId,
      plan,
      billingCycle,
      shopName: shopName || '',
      isFounder: String(isFounder),
    },
    subscription_data: {
      ...(trialDays && {
        trial_period_days: trialDays,
        // Si la tarjeta desaparece antes del cobro, se cancela en vez de dar acceso gratis.
        trial_settings: { end_behavior: { missing_payment_method: 'cancel' as const } },
      }),
      metadata: {
        shopId,
        plan,
        billingCycle,
        isFounder: String(isFounder),
      },
    },
  });

  if (!session.url) {
    throw new Error('Failed to create checkout session URL');
  }

  return {
    url: session.url,
    sessionId: session.id,
  };
}

/**
 * Create a portal session for managing subscription
 *
 * @param customerId - Stripe customer ID
 * @param returnUrl - URL to return to after portal session
 * @returns Portal session URL
 */
export async function createPortalSession(
  customerId: string,
  returnUrl: string
): Promise<string> {
  const session = await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
  });

  return session.url;
}

/**
 * Get subscription details
 *
 * @param subscriptionId - Stripe subscription ID
 * @returns Subscription details
 */
export async function getSubscription(subscriptionId: string) {
  return await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ['default_payment_method', 'items.data.price.product'],
  });
}

/**
 * Cancel subscription at end of period
 *
 * @param subscriptionId - Stripe subscription ID
 * @returns Updated subscription
 */
export async function cancelSubscription(subscriptionId: string) {
  return await stripe.subscriptions.update(subscriptionId, {
    cancel_at_period_end: true,
  });
}

/**
 * Reactivate cancelled subscription
 *
 * @param subscriptionId - Stripe subscription ID
 * @returns Updated subscription
 */
export async function reactivateSubscription(subscriptionId: string) {
  return await stripe.subscriptions.update(subscriptionId, {
    cancel_at_period_end: false,
  });
}

/**
 * Update subscription plan
 *
 * @param subscriptionId - Stripe subscription ID
 * @param newPriceId - New price ID
 * @returns Updated subscription
 */
export async function updateSubscriptionPlan(
  subscriptionId: string,
  newPriceId: string
) {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);

  return await stripe.subscriptions.update(subscriptionId, {
    items: [
      {
        id: subscription.items.data[0].id,
        price: newPriceId,
      },
    ],
  });
}

/**
 * Get or create Stripe customer
 *
 * @param email - Customer email
 * @param name - Customer name
 * @param metadata - Additional metadata
 * @returns Stripe customer
 */
export async function getOrCreateCustomer(
  email: string,
  name?: string,
  metadata?: Record<string, string>
) {
  // Try to find existing customer by email
  const existingCustomers = await stripe.customers.list({
    email: email.toLowerCase(),
    limit: 1,
  });

  if (existingCustomers.data.length > 0) {
    return existingCustomers.data[0];
  }

  // Create new customer
  return await stripe.customers.create({
    email: email.toLowerCase(),
    name,
    metadata,
  });
}

/**
 * Calculate prorated amount for plan upgrade
 *
 * @param subscriptionId - Current subscription ID
 * @param newPriceId - New price ID
 * @returns Prorated amount
 */
export async function calculateProratedAmount(
  subscriptionId: string,
  newPriceId: string
): Promise<number> {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const invoice = await stripe.invoices.create({
    subscription: subscriptionId,
    description: 'Plan upgrade proration',
  });

  // This is a simplified calculation
  // In production, use Stripe's built-in proration with subscription update
  return invoice.total || 0;
}
