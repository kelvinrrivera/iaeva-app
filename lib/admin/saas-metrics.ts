/**
 * Métricas del SaaS para el panel del owner (/admin/metricas).
 *
 * Dos capas, a propósito:
 *  - `computeSaasMetrics` es pura: recibe filas ya leídas y devuelve números. Se prueba sin
 *    base de datos.
 *  - `loadSaasMetrics` hace las consultas (todas agregadas, ninguna por negocio en bucle).
 *
 * ## Qué es MRR aquí
 *
 * Solo cuentan los negocios cuya suscripción de Stripe está `active`, al precio del catálogo
 * (`PLAN_CATALOG`) menos el descuento de fundador. Antes se multiplicaba **cada** negocio por
 * su plan, aunque estuviera en prueba o cancelado: la cifra salía inflada.
 *
 * Limitación declarada: `Shop` no guarda si el ciclo es mensual o anual, así que una
 * suscripción anual se cuenta a precio mensual de catálogo.
 *
 * ## Costes
 *
 * Salen de `OutcomeEvent.costMinor` (centavos de USD), que son **estimaciones** declaradas en
 * `lib/outcomes/costs.ts`, no facturas de Meta u OpenAI. Un evento sin coste conocido
 * (`costMinor = null`) no se suma como cero: se cuenta aparte y la fila se marca incompleta.
 */
import type { PrismaClient } from '@prisma/client';
import { PLAN_CATALOG, type PlanId } from '@/lib/billing/plans';

const DAY = 24 * 60 * 60 * 1000;

/** Días sin actividad a partir de los cuales un negocio que paga o prueba está en riesgo. */
export const INACTIVITY_DAYS = 14;
/** Ventana de la cohorte del embudo de activación. */
export const FUNNEL_DAYS = 90;
/** Pruebas que terminan en estos días o menos. */
export const TRIAL_ENDING_DAYS = 3;

export interface ShopMetricsRow {
  id: string;
  name: string;
  country: string;
  plan: string;
  subscriptionStatus: string | null;
  founderDiscountPct: number;
  createdAt: Date;
  trialEnd: Date | null;
  gracePeriodEndsAt: Date | null;
  whatsappConnected: boolean;
  firstAppointmentAt: Date | null;
  /** Última cita creada o mensaje entrante. */
  lastActivityAt: Date | null;
  /** Coste estimado de los últimos 30 días, en centavos de USD. */
  cost30dMinor: number;
  /** Eventos de los últimos 30 días sin coste conocido. */
  costUnknown30d: number;
  /** Mensajes salientes de los últimos 30 días. */
  outbound30d: number;
}

export interface ShopRef {
  id: string;
  name: string;
  country: string;
  plan: string;
  status: string | null;
}

export interface SaasMetrics {
  revenue: {
    mrr: number;
    arr: number;
    active: number;
    trialing: number;
    /** Lo que sumarían las pruebas si todas pasaran a pago. */
    trialMrrPotential: number;
    pastDue: number;
    /** MRR que se pierde si los impagos no se recuperan. */
    pastDueMrr: number;
    canceled: number;
    /** Sin suscripción en Stripe (nunca pasaron por el pago). */
    noSubscription: number;
    total: number;
    byPlan: Array<{ plan: string; name: string; active: number; mrr: number }>;
  };
  funnel: {
    days: number;
    registered: number;
    whatsapp: number;
    firstAppointment: number;
    paying: number;
  };
  byCountry: Array<{
    country: string;
    shops: number;
    paying: number;
    trialing: number;
    mrr: number;
    /** % de negocios del país que pagan. */
    conversionPct: number;
  }>;
  costs: {
    rows: Array<ShopRef & {
      revenue: number;
      cost: number;
      incomplete: boolean;
      margin: number;
      outbound: number;
    }>;
    totalCost: number;
    anyIncomplete: boolean;
  };
  risk: {
    inactive: Array<ShopRef & { lastActivityAt: string | null; daysInactive: number | null }>;
    pastDue: Array<ShopRef & { gracePeriodEndsAt: string | null; mrr: number }>;
    trialsEnding: Array<ShopRef & { trialEnd: string; hasAppointments: boolean }>;
  };
}

/** Precio mensual en USD del plan, con el descuento de fundador aplicado. */
export function monthlyPrice(plan: string, founderDiscountPct: number): number {
  const entry = PLAN_CATALOG[plan as PlanId];
  if (!entry) return 0;
  const pct = Math.min(100, Math.max(0, founderDiscountPct || 0));
  return Math.round(entry.usd * (1 - pct / 100) * 100) / 100;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const ref = (s: ShopMetricsRow): ShopRef => ({
  id: s.id, name: s.name, country: s.country, plan: s.plan, status: s.subscriptionStatus,
});

export function computeSaasMetrics(shops: ShopMetricsRow[], now: Date = new Date()): SaasMetrics {
  const status = (s: ShopMetricsRow) => s.subscriptionStatus ?? null;
  const active = shops.filter((s) => status(s) === 'active');
  const trialing = shops.filter((s) => status(s) === 'trialing');
  const pastDue = shops.filter((s) => status(s) === 'past_due' || status(s) === 'unpaid');
  const canceled = shops.filter((s) => status(s) === 'canceled' || status(s) === 'incomplete_expired');
  const price = (s: ShopMetricsRow) => monthlyPrice(s.plan, s.founderDiscountPct);

  const mrr = round2(active.reduce((a, s) => a + price(s), 0));

  const byPlan = (Object.keys(PLAN_CATALOG) as PlanId[]).map((p) => {
    const rows = active.filter((s) => s.plan === p);
    return { plan: p, name: PLAN_CATALOG[p].name, active: rows.length, mrr: round2(rows.reduce((a, s) => a + price(s), 0)) };
  });

  // Embudo: cohorte de negocios creados en los últimos FUNNEL_DAYS. Cada paso exige el
  // anterior para que el embudo nunca «crezca» hacia abajo.
  const cohort = shops.filter((s) => now.getTime() - s.createdAt.getTime() <= FUNNEL_DAYS * DAY);
  const wa = cohort.filter((s) => s.whatsappConnected);
  const firstAppt = wa.filter((s) => s.firstAppointmentAt);
  const paying = firstAppt.filter((s) => status(s) === 'active');

  // Por país
  const countries = new Map<string, ShopMetricsRow[]>();
  for (const s of shops) {
    const c = (s.country || '—').toUpperCase();
    countries.set(c, [...(countries.get(c) ?? []), s]);
  }
  const byCountry = [...countries.entries()]
    .map(([country, rows]) => {
      const pay = rows.filter((s) => status(s) === 'active');
      return {
        country,
        shops: rows.length,
        paying: pay.length,
        trialing: rows.filter((s) => status(s) === 'trialing').length,
        mrr: round2(pay.reduce((a, s) => a + price(s), 0)),
        conversionPct: rows.length ? Math.round((pay.length / rows.length) * 100) : 0,
      };
    })
    .sort((a, b) => b.mrr - a.mrr || b.shops - a.shops);

  // Coste frente a ingreso (30 días). Ingreso solo si paga: una prueba cuesta y no ingresa.
  const costRows = shops
    .filter((s) => s.cost30dMinor > 0 || s.costUnknown30d > 0 || s.outbound30d > 0)
    .map((s) => {
      const revenue = status(s) === 'active' ? price(s) : 0;
      const cost = round2(s.cost30dMinor / 100);
      return {
        ...ref(s),
        revenue,
        cost,
        incomplete: s.costUnknown30d > 0,
        margin: round2(revenue - cost),
        outbound: s.outbound30d,
      };
    })
    .sort((a, b) => a.margin - b.margin);

  // Riesgo
  const inactive = [...active, ...trialing]
    .map((s) => {
      const last = s.lastActivityAt;
      const days = last ? Math.floor((now.getTime() - last.getTime()) / DAY) : null;
      const created = Math.floor((now.getTime() - s.createdAt.getTime()) / DAY);
      return { s, days, created };
    })
    .filter(({ days, created }) => (days === null ? created >= INACTIVITY_DAYS : days >= INACTIVITY_DAYS))
    .sort((a, b) => (b.days ?? Infinity) - (a.days ?? Infinity))
    .map(({ s, days }) => ({
      ...ref(s),
      lastActivityAt: s.lastActivityAt ? s.lastActivityAt.toISOString() : null,
      daysInactive: days,
    }));

  const trialsEnding = trialing
    .filter((s) => s.trialEnd && s.trialEnd.getTime() >= now.getTime() && s.trialEnd.getTime() - now.getTime() <= TRIAL_ENDING_DAYS * DAY)
    .sort((a, b) => a.trialEnd!.getTime() - b.trialEnd!.getTime())
    .map((s) => ({ ...ref(s), trialEnd: s.trialEnd!.toISOString(), hasAppointments: !!s.firstAppointmentAt }));

  return {
    revenue: {
      mrr,
      arr: round2(mrr * 12),
      active: active.length,
      trialing: trialing.length,
      trialMrrPotential: round2(trialing.reduce((a, s) => a + price(s), 0)),
      pastDue: pastDue.length,
      pastDueMrr: round2(pastDue.reduce((a, s) => a + price(s), 0)),
      canceled: canceled.length,
      noSubscription: shops.filter((s) => !status(s)).length,
      total: shops.length,
      byPlan,
    },
    funnel: {
      days: FUNNEL_DAYS,
      registered: cohort.length,
      whatsapp: wa.length,
      firstAppointment: firstAppt.length,
      paying: paying.length,
    },
    byCountry,
    costs: {
      rows: costRows,
      totalCost: round2(costRows.reduce((a, r) => a + r.cost, 0)),
      anyIncomplete: costRows.some((r) => r.incomplete),
    },
    risk: {
      inactive,
      pastDue: pastDue.map((s) => ({
        ...ref(s),
        gracePeriodEndsAt: s.gracePeriodEndsAt ? s.gracePeriodEndsAt.toISOString() : null,
        mrr: price(s),
      })),
      trialsEnding,
    },
  };
}

/** Lee lo necesario con consultas agregadas y calcula las métricas. */
export async function loadSaasMetrics(db: PrismaClient, now: Date = new Date()): Promise<SaasMetrics> {
  const d30 = new Date(now.getTime() - 30 * DAY);

  const [shops, firstAppts, lastAppts, lastInbound, costs, unknownCosts, outbound] = await Promise.all([
    db.shop.findMany({
      select: {
        id: true, name: true, country: true, plan: true, subscriptionStatus: true,
        founderDiscountPct: true, createdAt: true, trialEnd: true, gracePeriodEndsAt: true,
        whatsappReadyAt: true, whatsappEnabled: true, wabaId: true,
      },
    }),
    db.appointment.groupBy({ by: ['shopId'], _min: { createdAt: true } }),
    db.appointment.groupBy({ by: ['shopId'], _max: { createdAt: true } }),
    db.inboxMessage.groupBy({ by: ['shopId'], where: { direction: 'inbound' }, _max: { createdAt: true } }),
    db.outcomeEvent.groupBy({
      by: ['shopId'],
      where: { occurredAt: { gte: d30 }, correctedAt: null, costMinor: { not: null } },
      _sum: { costMinor: true },
    }),
    db.outcomeEvent.groupBy({
      by: ['shopId'],
      where: { occurredAt: { gte: d30 }, correctedAt: null, costMinor: null },
      _count: { _all: true },
    }),
    db.inboxMessage.groupBy({
      by: ['shopId'],
      where: { direction: 'outbound', createdAt: { gte: d30 } },
      _count: { _all: true },
    }),
  ]);

  const first = new Map(firstAppts.map((r) => [r.shopId, r._min.createdAt]));
  const lastA = new Map(lastAppts.map((r) => [r.shopId, r._max.createdAt]));
  const lastI = new Map(lastInbound.map((r) => [r.shopId, r._max.createdAt]));
  const cost = new Map(costs.map((r) => [r.shopId, r._sum.costMinor ?? 0]));
  const unknown = new Map(unknownCosts.map((r) => [r.shopId, r._count._all]));
  const out = new Map(outbound.map((r) => [r.shopId, r._count._all]));

  const latest = (a?: Date | null, b?: Date | null) => (!a ? b ?? null : !b ? a : a > b ? a : b);

  const rows: ShopMetricsRow[] = shops.map((s) => ({
    id: s.id,
    name: s.name,
    country: s.country,
    plan: s.plan,
    subscriptionStatus: s.subscriptionStatus,
    founderDiscountPct: s.founderDiscountPct,
    createdAt: s.createdAt,
    trialEnd: s.trialEnd,
    gracePeriodEndsAt: s.gracePeriodEndsAt,
    whatsappConnected: !!s.whatsappReadyAt || (s.whatsappEnabled && !!s.wabaId),
    firstAppointmentAt: first.get(s.id) ?? null,
    lastActivityAt: latest(lastA.get(s.id), lastI.get(s.id)),
    cost30dMinor: cost.get(s.id) ?? 0,
    costUnknown30d: unknown.get(s.id) ?? 0,
    outbound30d: out.get(s.id) ?? 0,
  }));

  return computeSaasMetrics(rows, now);
}
