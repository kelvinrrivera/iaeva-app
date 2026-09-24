/**
 * Protecciones del webhook de Stripe (T13).
 *
 * Tres fallos que el plan nombra expresamente y que la implementación tenía.
 *
 * ## 1. «No asignar `active` por cualquier `checkout.session.completed`»
 *
 * El código consultaba Stripe para saber **qué plan** era —correcto, la metadata se puede
 * falsificar— pero luego escribía `subscriptionStatus: 'active'` sin mirar `sub.status`.
 *
 * Una sesión completada no significa suscripción activa. Puede quedar en `incomplete` si el
 * banco pide autenticación (SCA) y el cliente no la termina, o en `past_due` si el primer
 * cobro falla. En ambos casos la clínica se quedaba con acceso de pago sin haber pagado.
 *
 * ## 2. Sin deduplicación
 *
 * Stripe **reenvía** los webhooks cuando la respuesta tarda o falla. Reprocesar el mismo
 * evento no es inofensivo: si entre medias llegó otro más reciente, el reenvío lo revierte.
 *
 * ## 3. Eventos fuera de orden
 *
 * Stripe no garantiza el orden de entrega. El caso que importa: un
 * `customer.subscription.deleted` se procesa, y después llega retrasado un
 * `checkout.session.completed` de minutos antes. Sin comparar marcas de tiempo, la
 * suscripción cancelada vuelve a `active` — y la clínica sigue usando el producto sin
 * pagar, sin que nadie lo note hasta la siguiente conciliación.
 */

import type { PrismaClient } from '@prisma/client';

/**
 * Estados de suscripción de Stripe que conceden acceso.
 *
 * `trialing` sí: es un periodo de prueba legítimo y acordado.
 * `incomplete` **no**: la sesión se completó pero el pago está pendiente de autenticación.
 * `past_due` **no**: hubo cobro fallido; el acceso lo decide la política de gracia, no el
 * webhook.
 */
const ENTITLING_STATUSES: ReadonlySet<string> = new Set(['active', 'trialing']);

/** Estados reconocidos. Uno desconocido no se interpreta: se registra y no concede. */
const KNOWN_STATUSES: ReadonlySet<string> = new Set([
  'active', 'trialing', 'incomplete', 'incomplete_expired',
  'past_due', 'canceled', 'unpaid', 'paused',
]);

export type WebhookVerdict =
  | { process: true }
  | { process: false; reason: 'duplicate' | 'out_of_order'; detail: string };

/**
 * ¿Debe procesarse este evento?
 *
 * Se llama **antes** de tocar nada. Devuelve `false` para un reenvío ya procesado o para un
 * evento anterior al estado vigente.
 */
export async function shouldProcessEvent(
  prisma: PrismaClient,
  event: { id: string; type: string; created: number },
  shopId: string | null,
): Promise<WebhookVerdict> {
  const ya = await prisma.stripeEvent.findUnique({
    where: { id: event.id },
    select: { processedAt: true },
  });

  if (ya) {
    return {
      process: false,
      reason: 'duplicate',
      detail: `El evento ${event.id} ya se procesó el ${ya.processedAt.toISOString()}.`,
    };
  }

  if (!shopId) return { process: true };

  // Eventos fuera de orden: comparar con la marca del que fijó el estado actual.
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { subscriptionSyncedAt: true },
  });

  const eventAt = new Date(event.created * 1000);

  if (shop?.subscriptionSyncedAt && shop.subscriptionSyncedAt > eventAt) {
    return {
      process: false,
      reason: 'out_of_order',
      detail:
        `El evento es de ${eventAt.toISOString()} y el estado actual lo fijó uno de ` +
        `${shop.subscriptionSyncedAt.toISOString()}. Aplicarlo revertiría el estado.`,
    };
  }

  return { process: true };
}

/**
 * Registra el evento como procesado.
 *
 * Se llama **después** de aplicar los cambios, no antes: si el procesamiento falla a
 * mitad, el evento debe poder reintentarse, y Stripe lo reenviará.
 */
export async function markEventProcessed(
  prisma: PrismaClient,
  event: { id: string; type: string; created: number },
  shopId: string | null,
  outcome: string,
): Promise<void> {
  try {
    await prisma.stripeEvent.create({
      data: {
        id: event.id,
        type: event.type,
        stripeCreatedAt: new Date(event.created * 1000),
        shopId,
        outcome,
      },
    });
  } catch {
    // Colisión: otro proceso lo registró entre nuestra comprobación y ahora. No es un
    // error — el evento se procesó una vez, que es lo que importa.
  }
}

export interface SubscriptionAssessment {
  /** ¿Concede acceso de pago? */
  entitles: boolean;
  /** Estado tal como lo devuelve Stripe. */
  status: string;
  /** Por qué no concede, cuando no lo hace. */
  reason?: string;
}

/**
 * ¿Esta suscripción concede acceso?
 *
 * Se consulta `sub.status`, no la existencia de la sesión. Es la corrección del punto 1:
 * completar el pago en el navegador y tener una suscripción activa son cosas distintas.
 */
export function assessSubscription(sub: {
  status: string;
  cancel_at_period_end?: boolean | null;
}): SubscriptionAssessment {
  if (!KNOWN_STATUSES.has(sub.status)) {
    // Un estado que Stripe añada en el futuro no se interpreta como válido.
    return {
      entitles: false,
      status: sub.status,
      reason: `Estado no reconocido: "${sub.status}". No se concede acceso por defecto.`,
    };
  }

  if (!ENTITLING_STATUSES.has(sub.status)) {
    return {
      entitles: false,
      status: sub.status,
      reason:
        sub.status === 'incomplete'
          ? 'El pago quedó pendiente de autenticación (SCA) y no se completó.'
          : `La suscripción está en "${sub.status}".`,
    };
  }

  // `cancel_at_period_end` **sí** concede acceso: pagó el periodo en curso. Cancelar al
  // final no es cancelar ahora, y cortar el acceso antes de tiempo sería cobrar por algo
  // que no se entrega.
  return { entitles: true, status: sub.status };
}

/** Estado interno que corresponde a un estado de Stripe. */
export function mapSubscriptionStatus(stripeStatus: string): string {
  switch (stripeStatus) {
    case 'active': return 'active';
    case 'trialing': return 'trialing';
    case 'past_due': return 'past_due';
    case 'incomplete': return 'incomplete';
    case 'incomplete_expired':
    case 'canceled': return 'canceled';
    case 'unpaid': return 'suspended';
    case 'paused': return 'suspended';
    default: return 'unknown';
  }
}
