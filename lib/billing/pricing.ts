/**
 * Pure pricing helpers — safe to import from client components.
 *
 * NO Stripe SDK, NO Prisma. Just math and types so client UI can compute
 * displayed prices without pulling in the full Stripe client bundle.
 */

export type BillingCycle = 'monthly' | 'annual';

/**
 * Plan anual: se pagan 10 meses y se usan 12 («2 meses gratis»). Decisión de K. Rivera,
 * 2026-12-16. Antes era −20 %; «2 meses gratis» se entiende sin hacer cuentas y es lo que
 * dice la landing, así que el número sale de aquí y de ningún otro sitio.
 */
export const ANNUAL_FREE_MONTHS = 2;
export const ANNUAL_PAID_MONTHS = 12 - ANNUAL_FREE_MONTHS;

/** Precio del año completo: cuota mensual × 10. */
export function getAnnualPrice(monthlyPrice: number): number {
  return Math.round(monthlyPrice * ANNUAL_PAID_MONTHS * 100) / 100;
}

/** Lo que se ahorra al año frente a pagar mes a mes: dos cuotas. */
export function getAnnualSavings(monthlyPrice: number): number {
  return Math.round(monthlyPrice * ANNUAL_FREE_MONTHS * 100) / 100;
}

/**
 * Equivalente mensual del plan anual, para mostrar «32,50 USD/mes, facturado al año».
 * Redondeado a céntimos; el cobro real es `getAnnualPrice`.
 */
export function getAnnualMonthlyEquivalent(monthlyPrice: number): number {
  return Math.round((getAnnualPrice(monthlyPrice) / 12) * 100) / 100;
}
