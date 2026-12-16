/** Gasto del motor por mes UTC y proveedor, para el tope mensual (spec: 100 USD/mes). */
import { prisma } from '@/lib/db';

export type SpendProvider = 'DATAFORSEO' | 'OPENAI';

export function monthKey(now: Date): string {
  return now.toISOString().slice(0, 7);
}

export async function recordSpend(provider: SpendProvider, usd: number, now: Date): Promise<void> {
  if (!(usd > 0)) return;
  const month = monthKey(now);
  await prisma.prospectSpend.upsert({
    where: { month_provider: { month, provider } },
    create: { month, provider, usd },
    update: { usd: { increment: usd } },
  });
}

export async function monthSpend(now: Date): Promise<number> {
  const rows = await prisma.prospectSpend.findMany({ where: { month: monthKey(now) }, select: { usd: true } });
  return rows.reduce((sum, r) => sum + Number(r.usd), 0);
}

export function budgetUsd(): number {
  const v = Number(process.env.PROSPECTING_MONTHLY_BUDGET_USD);
  return Number.isFinite(v) && v > 0 ? v : 100;
}
