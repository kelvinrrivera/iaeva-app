-- T13: deduplicación de webhooks de Stripe y detección de eventos fuera de orden.

CREATE TABLE "StripeEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "stripeCreatedAt" TIMESTAMP(3) NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "shopId" TEXT,
    "outcome" TEXT,

    CONSTRAINT "StripeEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StripeEvent_shopId_stripeCreatedAt_idx"
    ON "StripeEvent"("shopId", "stripeCreatedAt");

-- Marca del evento que fijó el estado actual de la suscripción.
--
-- Stripe no garantiza el orden de entrega. Sin esta marca, un
-- `checkout.session.completed` retrasado podía devolver a `active` una suscripción que un
-- `customer.subscription.deleted` posterior ya había cancelado — y la clínica seguiría
-- usando el producto sin pagar.
ALTER TABLE "Shop" ADD COLUMN "subscriptionSyncedAt" TIMESTAMP(3);
