import { describe, it, expect } from 'vitest';
import { computeSaasMetrics, monthlyPrice, type ShopMetricsRow } from '@/lib/admin/saas-metrics';
import { PLAN_CATALOG } from '@/lib/billing/plans';

const NOW = new Date('2026-12-16T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const inDays = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

function shop(p: Partial<ShopMetricsRow>): ShopMetricsRow {
  return {
    id: p.id ?? Math.random().toString(36).slice(2),
    name: p.name ?? 'Clínica',
    country: 'ES',
    plan: 'TEAM',
    subscriptionStatus: null,
    founderDiscountPct: 0,
    createdAt: daysAgo(10),
    trialEnd: null,
    gracePeriodEndsAt: null,
    whatsappConnected: false,
    firstAppointmentAt: null,
    lastActivityAt: daysAgo(1),
    cost30dMinor: 0,
    costUnknown30d: 0,
    outbound30d: 0,
    ...p,
  };
}

describe('MRR', () => {
  it('solo cuenta suscripciones activas, no pruebas ni canceladas', () => {
    const m = computeSaasMetrics([
      shop({ subscriptionStatus: 'active', plan: 'SOLO' }),
      shop({ subscriptionStatus: 'trialing', plan: 'BUSINESS' }),
      shop({ subscriptionStatus: 'canceled', plan: 'BUSINESS' }),
      shop({ subscriptionStatus: null, plan: 'BUSINESS' }),
    ], NOW);
    expect(m.revenue.mrr).toBe(PLAN_CATALOG.SOLO.usd);
    expect(m.revenue.arr).toBe(PLAN_CATALOG.SOLO.usd * 12);
    expect(m.revenue.trialMrrPotential).toBe(PLAN_CATALOG.BUSINESS.usd);
    expect(m.revenue.canceled).toBe(1);
    expect(m.revenue.noSubscription).toBe(1);
  });

  it('aplica el descuento de fundador', () => {
    expect(monthlyPrice('TEAM', 50)).toBe(PLAN_CATALOG.TEAM.usd / 2);
    const m = computeSaasMetrics([shop({ subscriptionStatus: 'active', plan: 'TEAM', founderDiscountPct: 50 })], NOW);
    expect(m.revenue.mrr).toBe(PLAN_CATALOG.TEAM.usd / 2);
  });

  it('separa el MRR en riesgo por impago', () => {
    const m = computeSaasMetrics([shop({ subscriptionStatus: 'past_due', plan: 'TEAM' })], NOW);
    expect(m.revenue.mrr).toBe(0);
    expect(m.revenue.pastDueMrr).toBe(PLAN_CATALOG.TEAM.usd);
    expect(m.risk.pastDue).toHaveLength(1);
  });
});

describe('embudo de activación', () => {
  it('cada paso exige el anterior y excluye negocios fuera de la cohorte', () => {
    const m = computeSaasMetrics([
      shop({ whatsappConnected: false, firstAppointmentAt: daysAgo(2), subscriptionStatus: 'active' }),
      shop({ whatsappConnected: true }),
      shop({ whatsappConnected: true, firstAppointmentAt: daysAgo(3) }),
      shop({ whatsappConnected: true, firstAppointmentAt: daysAgo(3), subscriptionStatus: 'active' }),
      shop({ createdAt: daysAgo(200), whatsappConnected: true, subscriptionStatus: 'active' }),
    ], NOW);
    expect(m.funnel).toMatchObject({ registered: 4, whatsapp: 3, firstAppointment: 2, paying: 1 });
  });
});

describe('por país', () => {
  it('agrupa y calcula la conversión', () => {
    const m = computeSaasMetrics([
      shop({ country: 'mx', subscriptionStatus: 'active' }),
      shop({ country: 'MX' }),
      shop({ country: 'ES' }),
    ], NOW);
    const mx = m.byCountry.find((c) => c.country === 'MX')!;
    expect(mx).toMatchObject({ shops: 2, paying: 1, conversionPct: 50 });
    expect(m.byCountry[0].country).toBe('MX');
  });
});

describe('coste por negocio', () => {
  it('una prueba no ingresa y marca el coste incompleto si falta algún dato', () => {
    const m = computeSaasMetrics([
      shop({ id: 'a', subscriptionStatus: 'trialing', cost30dMinor: 250, costUnknown30d: 2 }),
      shop({ id: 'b', subscriptionStatus: 'active', plan: 'SOLO', cost30dMinor: 100 }),
    ], NOW);
    const a = m.costs.rows.find((r) => r.id === 'a')!;
    expect(a).toMatchObject({ revenue: 0, cost: 2.5, margin: -2.5, incomplete: true });
    expect(m.costs.rows[0].id).toBe('a');
    expect(m.costs.anyIncomplete).toBe(true);
  });
});

describe('riesgo', () => {
  it('detecta inactividad, también sin actividad nunca, y pruebas que terminan', () => {
    const m = computeSaasMetrics([
      shop({ id: 'old', subscriptionStatus: 'active', lastActivityAt: daysAgo(20) }),
      shop({ id: 'never', subscriptionStatus: 'trialing', lastActivityAt: null, createdAt: daysAgo(15) }),
      shop({ id: 'new', subscriptionStatus: 'trialing', lastActivityAt: null, createdAt: daysAgo(2), trialEnd: inDays(2) }),
      shop({ id: 'ok', subscriptionStatus: 'active', lastActivityAt: daysAgo(3) }),
      shop({ id: 'gone', subscriptionStatus: 'canceled', lastActivityAt: daysAgo(90) }),
    ], NOW);
    expect(m.risk.inactive.map((r) => r.id).sort()).toEqual(['never', 'old']);
    expect(m.risk.trialsEnding.map((r) => r.id)).toEqual(['new']);
    expect(m.risk.trialsEnding[0].hasAppointments).toBe(false);
  });
});
