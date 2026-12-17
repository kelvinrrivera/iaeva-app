/**
 * Euros para España (2026-12-17): los precios de Stripe llevan también su importe en EUR
 * (misma cifra). El Checkout de una clínica que trabaja en euros (España) pide `currency: 'eur'`; el resto
 * sigue en la moneda por defecto del precio (USD).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mocks } = vi.hoisted(() => ({
  mocks: { create: vi.fn(), findUnique: vi.fn() },
}));

vi.mock('@/lib/stripe/client', () => ({
  stripe: { checkout: { sessions: { create: mocks.create } } },
  resolvePriceId: async () => 'price_solo',
  STRIPE_FOUNDER_COUPON_ID: 'coupon_founder',
  TRIAL_DAYS: 14,
}));
vi.mock('@/lib/db', () => ({ prisma: { shop: { findUnique: mocks.findUnique } } }));

import { createCheckoutSession } from '@/lib/stripe/payments';

const shopRow = (currency: string) => ({
  currency,
  isFounder: false,
  founderDiscountPct: null,
  stripeCustomerId: null,
  stripeSubscriptionId: null,
});
const run = () =>
  createCheckoutSession({ shopId: 'shop_1', plan: 'SOLO', successUrl: 'https://x/ok', cancelUrl: 'https://x/no' });

describe('createCheckoutSession: moneda', () => {
  beforeEach(() => {
    mocks.create.mockReset().mockResolvedValue({ url: 'https://checkout', id: 'cs_1' });
    mocks.findUnique.mockReset();
  });

  it('una clínica que trabaja en euros (España) paga en euros', async () => {
    mocks.findUnique.mockResolvedValue(shopRow('EUR'));
    await run();
    expect(mocks.create.mock.calls[0][0].currency).toBe('eur');
  });

  it('una clínica en otra moneda no fija moneda (USD por defecto)', async () => {
    mocks.findUnique.mockResolvedValue(shopRow('MXN'));
    await run();
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty('currency');
  });

  it('lee la moneda de la clínica de la base de datos', async () => {
    mocks.findUnique.mockResolvedValue(shopRow('EUR'));
    await run();
    expect(mocks.findUnique.mock.calls[0][0].select.currency).toBe(true);
  });
});
