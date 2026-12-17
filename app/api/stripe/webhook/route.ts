/**
 * Stripe Webhook Handler
 *
 * Handles webhook events from Stripe for subscription management.
 *
 * POST /api/stripe/webhook
 */

import { NextRequest, NextResponse } from 'next/server';
import type { Plan } from '@prisma/client';
import { constructWebhookEvent, stripe, getPlanFromPriceId } from '@/lib/stripe/client';
import { prisma } from '@/lib/db';
import { headers } from 'next/headers';
import { sendPaymentFailedEmail } from '@/lib/email';
import { invoicePaidShopUpdate, invoiceSubscriptionId, markProspectPaying } from '@/lib/prospecting/paid-signal';
import {
  shouldProcessEvent,
  markEventProcessed,
  assessSubscription,
  mapSubscriptionStatus,
} from '@/lib/billing/webhook-guard';

/**
 * Resolve the shopId from a Stripe subscription, verifying DB ownership.
 *
 * Priority: DB record (stripeSubscriptionId) → metadata.shopId
 * Never trust metadata alone for writes without cross-checking DB.
 */
async function resolveShopIdFromSubscription(
  subscriptionId: string,
  metadataShopId?: string
): Promise<string | null> {
  // First check our DB — most trustworthy source
  const shopBySubId = await prisma.shop.findFirst({
    where: { stripeSubscriptionId: subscriptionId },
    select: { id: true },
  });
  if (shopBySubId) return shopBySubId.id;

  // New subscription not yet recorded — verify metadata shopId actually exists
  if (metadataShopId) {
    const shopExists = await prisma.shop.findUnique({
      where: { id: metadataShopId },
      select: { id: true },
    });
    if (shopExists) return shopExists.id;
  }

  return null;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.text();
    const signature = (await headers()).get('stripe-signature');

    if (!signature) {
      return NextResponse.json(
        { error: 'No signature provided' },
        { status: 400 }
      );
    }

    const event = constructWebhookEvent(body, signature);

    console.log(`Stripe webhook received: ${event.type}`);

    // T13: reenvíos y eventos fuera de orden.
    //
    // Stripe reenvía cuando la respuesta tarda o falla, y no garantiza el orden. El caso
    // que importa: se procesa una cancelación y después llega retrasado un
    // `checkout.session.completed` de minutos antes — sin esta comprobación, la
    // suscripción cancelada vuelve a `active` y la clínica sigue usando el producto sin
    // pagar.
    //
    // `shopId` se resuelve dentro de cada caso, así que aquí solo se comprueba el
    // duplicado; el orden se verifica cuando ya se sabe de qué clínica se trata.
    const guard = await shouldProcessEvent(prisma, event, null);
    if (!guard.process) {
      console.log(`[stripe] evento omitido (${guard.reason}): ${guard.detail}`);
      return NextResponse.json({ received: true, skipped: guard.reason });
    }

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as any;
        const subscriptionId = session.subscription;
        const customerId = session.customer;
        const metadataShopId = session.metadata?.shopId;

        if (!subscriptionId) break;

        const shopId = await resolveShopIdFromSubscription(subscriptionId, metadataShopId);
        if (!shopId) {
          console.error(`checkout.session.completed: could not resolve shop for sub ${subscriptionId}`);
          break;
        }

        // Derive plan from Stripe subscription (not from spoofable metadata)
        let plan: string | null = null;
        try {
          const sub = await stripe.subscriptions.retrieve(subscriptionId as string);
          const price = sub.items.data[0]?.price;
          const priceId = price?.id;
          if (priceId) {
            const matched = getPlanFromPriceId(priceId, price?.metadata);
            if (matched) plan = matched.plan;
          }
        } catch (e) {
          // Fallo transitorio de Stripe: se propaga para responder con error y que Stripe
          // reenvíe el evento. Tragarlo dejaba a una clínica que acababa de pagar en
          // `pending_payment` para siempre (E2E-H3).
          console.error('Failed to retrieve subscription for plan lookup:', (e as Error).message);
          throw e;
        }

        if (!plan) {
          console.error(`Unknown price_id for subscription ${subscriptionId} — shopId: ${shopId}`);
          break;
        }

        // T13: una sesión completada NO es una suscripción activa.
        //
        // Puede quedar en `incomplete` si el banco pide autenticación (SCA) y el cliente
        // no la termina, o en `past_due` si el primer cobro falla. Antes se escribía
        // `active` en todos los casos, así que la clínica se quedaba con acceso de pago
        // sin haber pagado.
        const subActual = await stripe.subscriptions.retrieve(subscriptionId as string);
        const veredicto = assessSubscription(subActual);

        if (!veredicto.entitles) {
          console.warn(
            `[stripe] checkout completado pero la suscripción no concede acceso ` +
            `(${veredicto.status}): ${veredicto.reason}`,
          );
          await prisma.shop.update({
            where: { id: shopId },
            data: {
              stripeCustomerId: customerId as string,
              stripeSubscriptionId: subscriptionId as string,
              subscriptionStatus: mapSubscriptionStatus(veredicto.status),
              subscriptionSyncedAt: new Date(event.created * 1000),
            },
          });
          await markEventProcessed(prisma, event, shopId, `no_entitle:${veredicto.status}`);
          break;
        }

        await prisma.shop.update({
          where: { id: shopId },
          data: {
            stripeCustomerId: customerId as string,
            stripeSubscriptionId: subscriptionId as string,
            plan: plan as Plan,
            subscriptionStatus: mapSubscriptionStatus(veredicto.status),
            subscriptionSyncedAt: new Date(event.created * 1000),
            gracePeriodEndsAt: null,
            // La prueba empieza al dar la tarjeta: su fin lo fija Stripe, no el alta.
            trialEnd: subActual.trial_end ? new Date(subActual.trial_end * 1000) : null,
          },
        });

        console.log(`Shop ${shopId} upgraded to ${plan} plan`);
        break;
      }

      case 'customer.subscription.updated': {
        const subscription = event.data.object as any;
        const shopId = await resolveShopIdFromSubscription(
          subscription.id,
          subscription.metadata?.shopId
        );

        if (!shopId) {
          console.warn(`customer.subscription.updated: no shop for sub ${subscription.id}`);
          break;
        }

        // Antes solo se registraba en el log: un cambio de plan desde el portal, el paso de
        // prueba a activa o una suscripción `unpaid` no llegaban a la clínica.
        // Un evento anterior al estado vigente no lo revierte (T13).
        const order = await shouldProcessEvent(prisma, event, shopId);
        if (!order.process) {
          console.log(`[stripe] subscription.updated omitido (${order.reason}): ${order.detail}`);
          break;
        }

        const status = String(subscription.status ?? '');
        const internal = mapSubscriptionStatus(status);
        if (internal === 'unknown') {
          // Un estado que Stripe añada en el futuro no se interpreta (mismo criterio que
          // `assessSubscription`).
          console.warn(`[stripe] subscription.updated con estado no reconocido: ${status}`);
          break;
        }

        const price = subscription.items?.data?.[0]?.price;
        const matched = price?.id ? getPlanFromPriceId(price.id, price.metadata) : null;

        await prisma.shop.update({
          where: { id: shopId },
          data: {
            subscriptionStatus: internal,
            ...(matched ? { plan: matched.plan as Plan } : {}),
            trialEnd: subscription.trial_end ? new Date(subscription.trial_end * 1000) : null,
            subscriptionSyncedAt: new Date(event.created * 1000),
          },
        });

        if (subscription.cancel_at_period_end) {
          console.log(`Shop ${shopId} subscription will be cancelled at period end`);
        }
        break;
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object as any;

        // Only use DB lookup — metadata can be missing on deleted subs
        const shopBySubId = await prisma.shop.findFirst({
          where: { stripeSubscriptionId: subscription.id },
          select: { id: true },
        });

        if (!shopBySubId) {
          console.warn(`customer.subscription.deleted: no shop found for sub ${subscription.id}`);
          break;
        }

        // Subscription cancelled — suspend the shop. We DON'T downgrade plan
        // because there's no free tier anymore; the plan stays as-is so they
        // can resubscribe to the same level easily.
        await prisma.shop.update({
          where: { id: shopBySubId.id },
          data: {
            subscriptionStatus: 'canceled',
            whatsappEnabled: false,
            stripeSubscriptionId: null,
          },
        });

        console.log(`Shop ${shopBySubId.id} subscription cancelled, suspended`);
        break;
      }

      case 'invoice.paid': {
        const invoice = event.data.object as any;
        const subscriptionId = invoiceSubscriptionId(invoice);
        const shop = subscriptionId
          ? await prisma.shop.findFirst({
              where: { stripeSubscriptionId: subscriptionId },
              select: { id: true, acquisitionRef: true },
            })
          : null;
        if (shop) {
          // Señal de pago para el motor de prospección (D-18): solo cobros reales (> 0).
          await markProspectPaying(prisma, shop.acquisitionRef, Number(invoice.amount_paid ?? 0)).catch((err) =>
            console.error('[stripe-webhook] prospect paid signal failed:', err),
          );
          // Cobro real: activa y quita el periodo de gracia. La factura de 0 del inicio de la
          // prueba no toca el estado (la clínica sigue en «trialing»).
          const update = invoicePaidShopUpdate(invoice);
          if (update) await prisma.shop.update({ where: { id: shop.id }, data: update });
          console.log(`Invoice paid for shop ${shop.id} — grace period cleared`);
        }
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as any;
        const shop = await prisma.shop.findFirst({
          where: { stripeSubscriptionId: invoiceSubscriptionId(invoice) ?? '__none__' },
          select: { id: true, name: true },
        });
        if (shop) {
          // Mark past_due and start 7-day grace period
          const gracePeriodEndsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
          await prisma.shop.update({
            where: { id: shop.id },
            data: { subscriptionStatus: 'past_due', gracePeriodEndsAt },
          });
          console.log(`Payment failed for shop ${shop.id} — grace period until ${gracePeriodEndsAt.toISOString()}`);

          // Fire-and-forget: notify the shop owner via email
          (async () => {
            try {
              const membership = await prisma.membership.findFirst({
                where: {
                  shopId: shop.id,
                  role: { in: ['ORG_ADMIN', 'SUPER_ADMIN'] },
                },
                include: { user: { select: { email: true } } },
                orderBy: { createdAt: 'asc' },
              });
              const ownerEmail = membership?.user?.email;
              if (ownerEmail) {
                await sendPaymentFailedEmail({
                  to: ownerEmail,
                  shopName: shop.name,
                  invoiceUrl: (invoice.hosted_invoice_url as string) ?? undefined,
                });
              } else {
                console.warn(`[stripe-webhook] No owner email found for shop ${shop.id}`);
              }
            } catch (err) {
              console.error('[stripe-webhook] Failed to send payment failed email:', err);
            }
          })();
        }
        break;
      }

      default:
        console.log(`Unhandled event type: ${event.type}`);
    }

    // Se registra al final, no al principio: si el procesamiento falla a mitad, el evento
    // debe poder reintentarse — y Stripe lo reenviará.
    await markEventProcessed(prisma, event, null, 'processed');

    return NextResponse.json({ received: true });

  } catch (error: any) {
    console.error('Stripe webhook error:', error?.message);
    return NextResponse.json(
      { error: 'Webhook handler failed' },
      { status: 400 }
    );
  }
}
