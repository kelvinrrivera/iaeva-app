/**
 * E2E-H3 — Si Stripe no respondía al consultar la suscripción tras un checkout, el webhook
 * contestaba 200 y marcaba el evento como procesado: Stripe no reintentaba y una clínica
 * que acababa de pagar se quedaba en `pending_payment`, sin servicio.
 */
import { describe, it, expect, vi } from 'vitest';

const { mocks } = vi.hoisted(() => ({
  mocks: {
    retrieve: vi.fn(),
    markEventProcessed: vi.fn(),
    shopUpdate: vi.fn(),
  },
}));

vi.mock('next/headers', () => ({ headers: async () => ({ get: () => 't=1,v1=x' }) }));
vi.mock('@/lib/stripe/client', () => ({
  constructWebhookEvent: () => ({ id: 'evt_1', type: 'checkout.session.completed', created: 1,
    data: { object: { subscription: 'sub_1', customer: 'cus_1', metadata: { shopId: 'shop_1' } } } }),
  stripe: { subscriptions: { retrieve: mocks.retrieve } },
  getPlanFromPriceId: () => ({ plan: 'SOLO' }),
}));
vi.mock('@/lib/db', () => ({ prisma: {
  shop: { findFirst: async () => null, findUnique: async () => ({ id: 'shop_1' }), update: mocks.shopUpdate },
} }));
vi.mock('@/lib/email', () => ({ sendPaymentFailedEmail: vi.fn() }));
vi.mock('@/lib/prospecting/paid-signal', () => ({ invoicePaidShopUpdate: vi.fn(), invoiceSubscriptionId: vi.fn(), markProspectPaying: vi.fn() }));
vi.mock('@/lib/billing/webhook-guard', async (orig) => ({
  ...(await orig<any>()),
  shouldProcessEvent: async () => ({ process: true }),
  markEventProcessed: mocks.markEventProcessed,
}));

import { POST } from '@/app/api/stripe/webhook/route';

describe('webhook de Stripe — fallos transitorios se reintentan', () => {
  it('si no se puede consultar la suscripción responde error y no marca el evento', async () => {
    mocks.retrieve.mockRejectedValue(new Error('Stripe no responde'));
    const res = await POST(new Request('http://x', { method: 'POST', body: '{}' }) as any);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(mocks.markEventProcessed).not.toHaveBeenCalled();
    expect(mocks.shopUpdate).not.toHaveBeenCalled();
  });
});
