import { describe, expect, it, vi } from 'vitest';
import { invoiceSubscriptionId, markProspectPaying } from '@/lib/prospecting/paid-signal';

describe('invoiceSubscriptionId', () => {
  it('lee la suscripción del formato actual (parent.subscription_details)', () => {
    expect(invoiceSubscriptionId({ parent: { subscription_details: { subscription: 'sub_new' } } })).toBe('sub_new');
  });
  it('acepta el formato antiguo y el objeto expandido', () => {
    expect(invoiceSubscriptionId({ subscription: 'sub_old' })).toBe('sub_old');
    expect(invoiceSubscriptionId({ parent: { subscription_details: { subscription: { id: 'sub_x' } } } })).toBe('sub_x');
  });
  it('null si no hay suscripción', () => {
    expect(invoiceSubscriptionId({})).toBeNull();
  });
});

function fakeDb(count: number, variantId: string | null = 'v1') {
  return {
    prospectClinic: {
      updateMany: vi.fn().mockResolvedValue({ count }),
      findUnique: vi.fn().mockResolvedValue({ variantId }),
    },
    prospectVariant: { update: vi.fn().mockResolvedValue({}) },
  };
}

describe('markProspectPaying', () => {
  it('primer cobro de una clínica atribuida: PAYING y paid += 1 en su variante', async () => {
    const db = fakeDb(1);
    expect(await markProspectPaying(db, 'cref000000000000000000000', 3900)).toBe(true);
    expect(db.prospectClinic.updateMany).toHaveBeenCalledWith({
      where: { id: 'cref000000000000000000000', status: { not: 'PAYING' } },
      data: { status: 'PAYING' },
    });
    expect(db.prospectVariant.update).toHaveBeenCalledWith({ where: { id: 'v1' }, data: { paid: { increment: 1 } } });
  });

  it('el segundo cobro no vuelve a sumar', async () => {
    const db = fakeDb(0);
    expect(await markProspectPaying(db, 'cref000000000000000000000', 3900)).toBe(false);
    expect(db.prospectVariant.update).not.toHaveBeenCalled();
  });

  it('una factura de 0 (inicio de prueba) no cuenta como pago', async () => {
    const db = fakeDb(1);
    expect(await markProspectPaying(db, 'cref000000000000000000000', 0)).toBe(false);
    expect(db.prospectClinic.updateMany).not.toHaveBeenCalled();
  });

  it('sin atribución no hace nada', async () => {
    const db = fakeDb(1);
    expect(await markProspectPaying(db, null, 3900)).toBe(false);
  });
});

import { invoicePaidShopUpdate } from '@/lib/prospecting/paid-signal';
import { trialEmailsAllowed } from '@/lib/trial/activation';

describe('invoicePaidShopUpdate', () => {
  it('un cobro real deja la clínica activa y sin periodo de gracia', () => {
    expect(invoicePaidShopUpdate({ amount_paid: 3900 })).toEqual({ subscriptionStatus: 'active', gracePeriodEndsAt: null });
  });
  it('la factura de 0 al empezar la prueba no la saca de «trialing»', () => {
    expect(invoicePaidShopUpdate({ amount_paid: 0, billing_reason: 'subscription_create' })).toBeNull();
  });
});

describe('trialEmailsAllowed', () => {
  it('solo suscripciones en prueba que no van a cancelarse', () => {
    expect(trialEmailsAllowed({ status: 'trialing', cancel_at_period_end: false })).toBe(true);
    expect(trialEmailsAllowed({ status: 'trialing', cancel_at_period_end: true })).toBe(false);
    expect(trialEmailsAllowed({ status: 'trialing', cancel_at_period_end: false, cancel_at: 1767225600 })).toBe(false);
    expect(trialEmailsAllowed({ status: 'canceled', cancel_at_period_end: false })).toBe(false);
  });
});
