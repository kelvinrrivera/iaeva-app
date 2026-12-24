/**
 * Resumen de cobros de una clínica: lo cobrado, lo que falta por cobrar y las deudas.
 *
 * Los periodos se cortan en la hora de la clínica. El servidor corre en UTC: con su reloj,
 * lo cobrado a las 22:00 en Santo Domingo caía en el día siguiente.
 */
import type { PrismaClient } from '@prisma/client';
import { weekdayOf, zonedDate, zonedTimeToInstant } from '@/lib/time/zoned';

export type FinancePeriod = 'today' | 'week' | 'month';

const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/** Días (YYYY-MM-DD) del periodo que contiene `today`. La semana empieza en lunes. */
function periodDays(period: FinancePeriod, today: string): string[] {
  if (period === 'today') return [today];
  if (period === 'week') {
    const monday = addDays(today, -((weekdayOf(today) + 6) % 7));
    return Array.from({ length: 7 }, (_, n) => addDays(monday, n));
  }
  const [y, m] = today.split('-').map(Number);
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length }, (_, n) => addDays(`${today.slice(0, 7)}-01`, n));
}

export async function financeSummary(
  db: Pick<PrismaClient, 'appointment' | 'client'>,
  shop: { id: string; timezone: string },
  period: FinancePeriod,
  now = new Date(),
) {
  const shopId = shop.id;
  const days = periodDays(period, zonedDate(now, shop.timezone));
  const range = {
    gte: zonedTimeToInstant(days[0], 0, shop.timezone),
    lt: zonedTimeToInstant(addDays(days[days.length - 1], 1), 0, shop.timezone),
  };
  const detail = {
    service: { select: { name: true, priceMinor: true } },
    professional: { select: { name: true } },
  };

  const [transactions, pending, debtors] = await Promise.all([
    db.appointment.findMany({
      where: { shopId, paidAt: range },
      select: { id: true, clientName: true, paidAmountMinor: true, paidAt: true, paymentMethod: true, ...detail },
      orderBy: { paidAt: 'desc' },
    }),
    db.appointment.findMany({
      where: { shopId, startTime: range, paidAt: null, status: { notIn: ['CANCELLED', 'NO_SHOW'] } },
      select: { id: true, clientName: true, startTime: true, status: true, ...detail },
      orderBy: { startTime: 'asc' },
    }),
    db.client.findMany({
      where: { shopId, debtAmountMinor: { gt: 0 } },
      select: { id: true, name: true, phoneNumber: true, debtAmountMinor: true },
      orderBy: { debtAmountMinor: 'desc' },
    }),
  ]);

  const byPaymentMethod: Record<string, number> = { CASH: 0, CARD: 0, TRANSFER: 0, DEBT: 0, OTHER: 0 };
  const chart = new Map(days.map((date) => [date, { date, label: String(Number(date.slice(8))), collected: 0, pending: 0 }]));
  let totalCollected = 0;
  let totalPending = 0;

  for (const a of transactions) {
    const amount = a.paidAmountMinor ?? a.service?.priceMinor ?? 0;
    const method = a.paymentMethod ?? 'OTHER';
    byPaymentMethod[method] = (byPaymentMethod[method] ?? 0) + amount;
    totalCollected += amount;
    const day = chart.get(zonedDate(a.paidAt!, shop.timezone));
    if (day) day.collected += amount;
  }
  for (const a of pending) {
    const amount = a.service?.priceMinor ?? 0;
    totalPending += amount;
    const day = chart.get(zonedDate(a.startTime, shop.timezone));
    if (day) day.pending += amount;
  }

  return {
    period,
    timezone: shop.timezone,
    summary: {
      totalCollected,
      totalPending,
      totalDebt: debtors.reduce((sum, c) => sum + c.debtAmountMinor, 0),
      byPaymentMethod,
      transactionsCount: transactions.length,
      pendingCount: pending.length,
      clientsWithDebt: debtors.length,
    },
    transactions,
    pending,
    debtors,
    dailyChart: period === 'today' ? [] : [...chart.values()],
  };
}
