/** Datos del panel /admin/prospeccion. Solo lectura. */
import { prisma } from '@/lib/db';
import { enabledCountries, prospectingEnabled } from './config';
import { buildFunnel, type FunnelLine, type FunnelRow } from './funnel';
import { dailySendCap, shouldAutoPause } from './policy';
import { budgetUsd, monthSpend } from './spend';

const DAY = 86_400_000;
const DELIVERED = ['SENT', 'BOUNCED', 'COMPLAINED'] as const;

export type ProspectingDashboard = {
  enabled: boolean;
  countries: string[];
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
  const days = first?.sentAt ? (now.getTime() - first.sentAt.getTime()) / DAY : 0;

  return {
    enabled: prospectingEnabled(),
    countries: enabledCountries(),
    funnel: buildFunnel(rows),
    today: { sent: sentToday, cap: dailySendCap(days) },
    last24h: { ...stats, pause: pause.pause, reason: pause.reason },
    spend: { month: spent, cap: budgetUsd() },
    queued,
    replies: replies.map((r) => ({
      id: r.id, clinic: r.clinic.name, country: r.clinic.country, classification: r.classification, subject: r.subject, at: r.createdAt,
    })),
  };
}
