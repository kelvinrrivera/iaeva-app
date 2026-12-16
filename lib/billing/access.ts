/**
 * ¿Tiene servicio esta clínica? Decide si el asistente responde y si la página de reservas
 * acepta citas.
 *
 * Antes no lo miraba nadie: la prueba «terminaba» en la base de datos, pero el asistente
 * seguía contestando sin suscripción. Con la prueba de 14 días con tarjeta
 * (2026-12-16), la prueba vive en Stripe y aquí se traduce su estado a acceso sí o no.
 *
 * Sin Prisma ni Stripe: función pura, se prueba sola.
 */

export interface ServiceAccessInput {
  subscriptionStatus: string | null;
  trialEnd?: Date | null;
  stripeSubscriptionId?: string | null;
}

/**
 * Estados que cortan el servicio:
 *  - `pending_payment`: se dio de alta pero no ha dado la tarjeta; la prueba no empezó.
 *  - `incomplete` / `incomplete_expired`: el primer cobro o la autenticación del banco
 *    no se completó.
 *  - `canceled`, `unpaid`, `suspended`: sin suscripción o con la gracia de impago vencida.
 *
 * `past_due` mantiene el servicio: es la gracia de 7 días tras un cobro fallido, y la
 * corta el cron `downgrade-grace-expired` pasándola a `suspended`.
 *
 * Un estado vacío (`null`) es una clínica anterior a la facturación o creada a mano por el
 * equipo (la demo): se deja con servicio para no apagar nada que hoy funciona.
 */
export const NO_SERVICE_STATUSES: ReadonlySet<string> = new Set([
  'pending_payment',
  'incomplete',
  'incomplete_expired',
  'canceled',
  'unpaid',
  'suspended',
]);

export function hasServiceAccess(shop: ServiceAccessInput, now: Date = new Date()): boolean {
  const status = shop.subscriptionStatus ?? '';
  if (NO_SERVICE_STATUSES.has(status)) return false;

  // Prueba antigua, sin tarjeta y sin suscripción en Stripe: termina en su fecha. Con
  // suscripción, la fecha la gestiona Stripe (cobra o cancela) y llega por webhook.
  if (status === 'trialing' && !shop.stripeSubscriptionId && shop.trialEnd && shop.trialEnd <= now) {
    return false;
  }
  return true;
}
