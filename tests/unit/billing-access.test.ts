import { describe, expect, it } from 'vitest';
import { hasServiceAccess, NO_SERVICE_STATUSES } from '@/lib/billing/access';
import { getAnnualMonthlyEquivalent, getAnnualPrice, getAnnualSavings, ANNUAL_FREE_MONTHS } from '@/lib/billing/pricing';
import { PLAN_CATALOG, PLAN_IDS, TRIAL_DAYS } from '@/lib/billing/plans';
import { isAcceptingBookings } from '@/lib/public-booking/shop';

const now = new Date('2026-12-16T12:00:00Z');
const ayer = new Date('2026-12-15T12:00:00Z');
const manana = new Date('2026-12-17T12:00:00Z');

describe('hasServiceAccess', () => {
  it('sin tarjeta (pending_payment) no hay servicio: la prueba no ha empezado', () => {
    expect(hasServiceAccess({ subscriptionStatus: 'pending_payment' }, now)).toBe(false);
  });

  it.each(['incomplete', 'incomplete_expired', 'canceled', 'unpaid', 'suspended'])('%s corta el servicio', (s) => {
    expect(hasServiceAccess({ subscriptionStatus: s, stripeSubscriptionId: 'sub_1' }, now)).toBe(false);
  });

  it('active y trialing con suscripción en Stripe tienen servicio', () => {
    expect(hasServiceAccess({ subscriptionStatus: 'active', stripeSubscriptionId: 'sub_1' }, now)).toBe(true);
    // Con suscripción, la fecha de prueba la gestiona Stripe: aunque haya pasado, manda el webhook.
    expect(hasServiceAccess({ subscriptionStatus: 'trialing', stripeSubscriptionId: 'sub_1', trialEnd: ayer }, now)).toBe(true);
  });

  it('past_due mantiene el servicio durante la gracia', () => {
    expect(hasServiceAccess({ subscriptionStatus: 'past_due', stripeSubscriptionId: 'sub_1' }, now)).toBe(true);
  });

  it('prueba antigua sin tarjeta: termina en su fecha', () => {
    expect(hasServiceAccess({ subscriptionStatus: 'trialing', trialEnd: manana }, now)).toBe(true);
    expect(hasServiceAccess({ subscriptionStatus: 'trialing', trialEnd: ayer }, now)).toBe(false);
  });

  it('estado vacío (clínica anterior a la facturación o la demo) conserva el servicio', () => {
    expect(hasServiceAccess({ subscriptionStatus: null }, now)).toBe(true);
  });

  it('la página de reservas se cierra con los mismos estados', () => {
    for (const s of NO_SERVICE_STATUSES) {
      expect(isAcceptingBookings({ bookingPageEnabled: true, subscriptionStatus: s })).toBe(false);
    }
    expect(isAcceptingBookings({ bookingPageEnabled: true, subscriptionStatus: 'trialing' })).toBe(true);
  });
});

describe('precio anual: 2 meses gratis', () => {
  it('el año son 10 cuotas', () => {
    expect(ANNUAL_FREE_MONTHS).toBe(2);
    expect(getAnnualPrice(39)).toBe(390);
    expect(getAnnualPrice(79)).toBe(790);
    expect(getAnnualPrice(149)).toBe(1490);
  });

  it('el ahorro son 2 cuotas y el equivalente mensual cuadra con el total', () => {
    for (const id of PLAN_IDS) {
      const m = PLAN_CATALOG[id].usd;
      expect(getAnnualSavings(m)).toBe(m * 2);
      expect(Math.abs(getAnnualMonthlyEquivalent(m) * 12 - getAnnualPrice(m))).toBeLessThan(0.07);
    }
  });

  it('la prueba es de 14 días', () => {
    expect(TRIAL_DAYS).toBe(14);
  });
});
