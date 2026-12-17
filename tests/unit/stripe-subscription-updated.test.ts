/**
 * `customer.subscription.updated` solo escribía un log. Un cambio de plan desde el portal
 * de Stripe, el paso de prueba a activa o una suscripción que queda `unpaid` no llegaban a
 * la clínica. Ahora se sincronizan estado, plan y fin de prueba, respetando el orden de
 * los eventos (uno antiguo no revierte el estado vigente).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mocks, ev } = vi.hoisted(() => ({
  mocks: { shopUpdate: vi.fn(), markEventProcessed: vi.fn(), shouldProcess: vi.fn() },
  ev: { current: null as any },
}));

vi.mock('next/headers', () => ({ headers: async () => ({ get: () => 't=1,v1=x' }) }));
vi.mock('@/lib/stripe/client', () => ({
  constructWebhookEvent: () => ev.current,
  stripe: { subscriptions: { retrieve: vi.fn() } },
  getPlanFromPriceId: (id: string) => (id === 'price_business' ? { plan: 'BUSINESS', cycle: 'monthly' } : null),
}));
vi.mock('@/lib/db', () => ({ prisma: {
  shop: { findFirst: async () => ({ id: 'shop_1' }), findUnique: async () => ({ id: 'shop_1' }), update: mocks.shopUpdate },
} }));
vi.mock('@/lib/email', () => ({ sendPaymentFailedEmail: vi.fn() }));
vi.mock('@/lib/prospecting/paid-signal', () => ({ invoicePaidShopUpdate: vi.fn(), invoiceSubscriptionId: vi.fn(), markProspectPaying: vi.fn() }));
vi.mock('@/lib/billing/webhook-guard', async (orig) => ({
  ...(await orig<any>()),
  shouldProcessEvent: (...a: unknown[]) => mocks.shouldProcess(...a),
  markEventProcessed: mocks.markEventProcessed,
}));

import { POST } from '@/app/api/stripe/webhook/route';

const event = (sub: Record<string, unknown>) => ({
  id: 'evt_u', type: 'customer.subscription.updated', created: 1_800_000_000,
  data: { object: { id: 'sub_1', metadata: { shopId: 'shop_1' }, items: { data: [{ price: { id: 'price_business', metadata: {} } }] }, ...sub } },
});
const send = () => POST(new Request('http://x', { method: 'POST', body: '{}' }) as any);

describe('customer.subscription.updated', () => {
  beforeEach(() => {
    mocks.shopUpdate.mockReset().mockResolvedValue({});
    mocks.markEventProcessed.mockReset();
    mocks.shouldProcess.mockReset().mockResolvedValue({ process: true });
  });

  it('sincroniza estado, plan y fin de prueba', async () => {
    ev.current = event({ status: 'active', trial_end: null });
    const res = await send();
    expect(res.status).toBe(200);
    const data = mocks.shopUpdate.mock.calls[0][0].data;
    expect(mocks.shopUpdate.mock.calls[0][0].where).toEqual({ id: 'shop_1' });
    expect(data.subscriptionStatus).toBe('active');
    expect(data.plan).toBe('BUSINESS');
    expect(data.trialEnd).toBeNull();
    expect(data.subscriptionSyncedAt).toEqual(new Date(1_800_000_000 * 1000));
  });

  it('una suscripción impagada deja la clínica suspendida y conserva el plan si el precio es desconocido', async () => {
    ev.current = event({ status: 'unpaid', items: { data: [{ price: { id: 'price_raro', metadata: {} } }] } });
    await send();
    const data = mocks.shopUpdate.mock.calls[0][0].data;
    expect(data.subscriptionStatus).toBe('suspended');
    expect(data).not.toHaveProperty('plan');
  });

  it('un evento antiguo no revierte el estado vigente', async () => {
    mocks.shouldProcess.mockImplementation(async (_p: unknown, _e: unknown, shopId: string | null) =>
      shopId ? { process: false, reason: 'out_of_order', detail: 'x' } : { process: true });
    ev.current = event({ status: 'past_due' });
    const res = await send();
    expect(res.status).toBe(200);
    expect(mocks.shopUpdate).not.toHaveBeenCalled();
  });

  it('un estado que Stripe añada en el futuro no se interpreta', async () => {
    ev.current = event({ status: 'estado_nuevo' });
    await send();
    expect(mocks.shopUpdate).not.toHaveBeenCalled();
  });
});
