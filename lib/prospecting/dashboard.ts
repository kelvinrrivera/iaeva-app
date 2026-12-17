/** Datos del panel /admin/prospeccion. Solo lectura. */
import { prisma } from '@/lib/db';
import { getControl, type ControlState } from './control-store';
import { buildFunnel, type FunnelLine, type FunnelRow } from './funnel';
import { dailySendCap, shouldAutoPause } from './policy';
import { monthKey, monthSpend } from './spend';

const DAY = 86_400_000;
const DELIVERED = ['SENT', 'BOUNCED', 'COMPLAINED'] as const;

export type DayPoint = { day: string; sent: number; replies: number; bounced: number };

export type ProspectingDashboard = {
  control: ControlState;
  statusCounts: Record<string, number>;
  days: DayPoint[];
  health7d: { sent: number; bounced: number; complained: number };
  spendByProvider: Array<{ provider: string; usd: number }>;
  variants: Array<{ key: string; angle: string; active: boolean; sends: number; trials: number; paid: number }>;
  events: Array<{ id: string; type: string; detail: string | null; actor: string | null; at: Date }>;
  crons: Array<{ name: string; startedAt: Date; status: string; itemsSent: number; itemsErrors: number; errorMessage: string | null }>;
  activation: Array<{ shop: string; step: string; at: Date }>;
  suppressions: number;
  funnel: FunnelLine[];
  today: { sent: number; cap: number };
  last24h: { sent: number; bounced: number; complained: number; pause: boolean; reason?: string };
  spend: { month: number; cap: number };
  queued: number;
  replies: Array<{ id: string; clinic: string; country: string; classification: string | null; subject: string; at: Date }>;
};

export async function loadProspectingDashboard(now = new Date()): Promise<ProspectingDashboard> {
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const since24h = new Date(now.getTime() - DAY);

  const [clinics, messageGroups, first, sentToday, last24, spent, queued, replies] = await Promise.all([
    prisma.prospectClinic.findMany({
      select: { id: true, country: true, category: true, status: true, shopId: true, variant: { select: { key: true } } },
    }),
    prisma.prospectMessage.groupBy({
      by: ['clinicId', 'direction'],
      where: { OR: [{ direction: 'IN' }, { direction: 'OUT', step: { not: null }, status: { in: [...DELIVERED] } }] },
    }),
    prisma.prospectMessage.findFirst({
      where: { direction: 'OUT', step: { not: null }, sentAt: { not: null } },
      orderBy: { sentAt: 'asc' },
      select: { sentAt: true },
    }),
    prisma.prospectMessage.count({ where: { direction: 'OUT', step: { not: null }, sentAt: { gte: startOfDay } } }),
    prisma.prospectMessage.groupBy({
      by: ['status'],
      where: { direction: 'OUT', step: { not: null }, sentAt: { gte: since24h } },
      _count: { _all: true },
    }),
    monthSpend(now),
    prisma.prospectClinic.count({ where: { status: { in: ['QUEUED', 'IN_SEQUENCE'] }, nextSendAt: { lte: now } } }),
    prisma.prospectMessage.findMany({
      where: { direction: 'IN' },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, classification: true, subject: true, createdAt: true, clinic: { select: { name: true, country: true } } },
    }),
  ]);

  const since14 = new Date(now.getTime() - 14 * DAY);
  const since7 = new Date(now.getTime() - 7 * DAY);
  const [control, statusRows, recentOut, recentIn, spendRows, variants, events, crons, activation, suppressions] = await Promise.all([
    getControl(),
    prisma.prospectClinic.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.prospectMessage.findMany({
      where: { direction: 'OUT', step: { not: null }, sentAt: { gte: since14 } },
      select: { sentAt: true, status: true },
    }),
    prisma.prospectMessage.findMany({ where: { direction: 'IN', createdAt: { gte: since14 } }, select: { createdAt: true } }),
    prisma.prospectSpend.findMany({ where: { month: monthKey(now) }, select: { provider: true, usd: true } }),
    prisma.prospectVariant.findMany({ select: { key: true, angle: true, active: true, sends: true, trials: true, paid: true }, orderBy: { key: 'asc' } }),
    prisma.prospectEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 30 }),
    prisma.cronRun.findMany({
      where: { name: { in: ['prospect-discover', 'prospect-send', 'trial-activation'] } },
      orderBy: { startedAt: 'desc' },
      take: 15,
      select: { name: true, startedAt: true, status: true, itemsSent: true, itemsErrors: true, errorMessage: true },
    }),
    prisma.shopActivationEmail.findMany({ orderBy: { sentAt: 'desc' }, take: 10, select: { step: true, sentAt: true, shop: { select: { name: true } } } }),
    prisma.prospectSuppression.count(),
  ]);

  const dayKey = (d: Date) => d.toISOString().slice(0, 10);
  const days: DayPoint[] = Array.from({ length: 14 }, (_, i) => ({
    day: dayKey(new Date(now.getTime() - (13 - i) * DAY)), sent: 0, replies: 0, bounced: 0,
  }));
  const byDay = new Map(days.map((d) => [d.day, d]));
  const health7d = { sent: 0, bounced: 0, complained: 0 };
  for (const m of recentOut) {
    if (!m.sentAt || !DELIVERED.includes(m.status as (typeof DELIVERED)[number])) continue;
    const p = byDay.get(dayKey(m.sentAt));
    if (p) { p.sent++; if (m.status === 'BOUNCED') p.bounced++; }
    if (m.sentAt >= since7) {
      health7d.sent++;
      if (m.status === 'BOUNCED') health7d.bounced++;
      if (m.status === 'COMPLAINED') health7d.complained++;
    }
  }
  for (const m of recentIn) {
    const p = byDay.get(dayKey(m.createdAt));
    if (p) p.replies++;
  }

  const shopIds = clinics.map((c) => c.shopId).filter((s): s is string => !!s);
  const connected = new Set(
    (shopIds.length
      ? await prisma.shop.findMany({ where: { id: { in: shopIds }, whatsappEnabled: true }, select: { id: true } })
      : []
    ).map((s) => s.id),
  );

  const byClinic = new Map<string, Array<'IN' | 'OUT'>>();
  for (const g of messageGroups) {
    const list = byClinic.get(g.clinicId) ?? [];
    list.push(g.direction);
    byClinic.set(g.clinicId, list);
  }
  const rows: FunnelRow[] = clinics.flatMap((c): FunnelRow[] => {
    const base = {
      clinicId: c.id, country: c.country, category: c.category, variant: c.variant?.key ?? null,
      status: c.status, whatsappConnected: !!c.shopId && connected.has(c.shopId),
    };
    const dirs = byClinic.get(c.id);
    return dirs?.length ? dirs.map((direction) => ({ ...base, direction })) : [{ ...base, direction: null }];
  });

  const n = (s: string) => last24.find((r) => r.status === s)?._count._all ?? 0;
  const stats = { sent: n('SENT') + n('BOUNCED') + n('COMPLAINED'), bounced: n('BOUNCED'), complained: n('COMPLAINED') };
  const pause = shouldAutoPause(stats);
  const warmupDays = first?.sentAt ? (now.getTime() - first.sentAt.getTime()) / DAY : 0;

  return {
    control,
    statusCounts: Object.fromEntries(statusRows.map((r) => [r.status, r._count._all])),
    days,
    health7d,
    spendByProvider: spendRows.map((r) => ({ provider: r.provider, usd: Number(r.usd) })),
    variants,
    events: events.map((e) => ({ id: e.id, type: e.type, detail: e.detail, actor: e.actor, at: e.createdAt })),
    crons,
    activation: activation.map((a) => ({ shop: a.shop.name, step: a.step, at: a.sentAt })),
    suppressions,
    funnel: buildFunnel(rows),
    today: { sent: sentToday, cap: Math.min(dailySendCap(warmupDays), control.dailyCapMax) },
    last24h: { ...stats, pause: pause.pause, reason: pause.reason },
    spend: { month: spent, cap: control.monthlyBudgetUsd },
    queued,
    replies: replies.map((r) => ({
      id: r.id, clinic: r.clinic.name, country: r.clinic.country, classification: r.classification, subject: r.subject, at: r.createdAt,
    })),
  };
}
