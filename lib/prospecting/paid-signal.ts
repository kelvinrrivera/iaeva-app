/** Señal de pago para el motor: la métrica que manda son las clínicas de pago atribuidas. */

type InvoiceLike = {
  subscription?: string | { id: string } | null;
  parent?: { subscription_details?: { subscription?: string | { id: string } | null } | null } | null;
};

/**
 * Id de la suscripción de una factura. Desde la API 2025-03-31 (basil) Stripe la mueve a
 * `parent.subscription_details.subscription`; `invoice.subscription` ya no viene.
 */
export function invoiceSubscriptionId(invoice: InvoiceLike): string | null {
  const s = invoice.parent?.subscription_details?.subscription ?? invoice.subscription ?? null;
  if (!s) return null;
  return typeof s === 'string' ? s : s.id;
}

type PaidDb = {
  prospectClinic: {
    updateMany(args: { where: { id: string; status: { not: 'PAYING' } }; data: { status: 'PAYING' } }): Promise<{ count: number }>;
    findUnique(args: { where: { id: string }; select: { variantId: true } }): Promise<{ variantId: string | null } | null>;
  };
  prospectVariant: { update(args: { where: { id: string }; data: { paid: { increment: 1 } } }): Promise<unknown> };
};

/** Primer cobro real de una clínica atribuida: PAYING y +1 pago a su variante. Idempotente. */
export async function markProspectPaying(db: PaidDb, acquisitionRef: string | null, amountPaid: number): Promise<boolean> {
  if (!acquisitionRef || !(amountPaid > 0)) return false;
  const { count } = await db.prospectClinic.updateMany({
    where: { id: acquisitionRef, status: { not: 'PAYING' } },
    data: { status: 'PAYING' },
  });
  if (count === 0) return false;
  const clinic = await db.prospectClinic.findUnique({ where: { id: acquisitionRef }, select: { variantId: true } });
  if (clinic?.variantId) {
    await db.prospectVariant.update({ where: { id: clinic.variantId }, data: { paid: { increment: 1 } } });
  }
  return true;
}

/**
 * Qué escribe `invoice.paid` en la clínica. La factura de 0 que Stripe emite al crear una
 * suscripción con prueba no es un cobro: si marcara «active», la clínica dejaría de estar en
 * prueba y no recibiría el aviso de renovación.
 */
export function invoicePaidShopUpdate(invoice: { amount_paid?: number | null; billing_reason?: string | null }):
  { subscriptionStatus: 'active'; gracePeriodEndsAt: null } | null {
  if (!(Number(invoice.amount_paid ?? 0) > 0)) return null;
  return { subscriptionStatus: 'active', gracePeriodEndsAt: null };
}
