-- API pública v1: claves, webhooks e identificadores externos.

-- AlterTable
ALTER TABLE "Appointment" ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "source" TEXT;

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "Professional" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "TimeBlock" ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "source" TEXT;

-- CreateTable
CREATE TABLE "ApiKey" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY['read', 'write']::TEXT[],
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookEndpoint" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "events" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "WebhookEndpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "shopId" TEXT NOT NULL,
    "endpointId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "source" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastStatusCode" INTEGER,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMP(3),

CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ApiKey_hash_key" ON "ApiKey"("hash");

-- CreateIndex
CREATE INDEX "ApiKey_shopId_idx" ON "ApiKey"("shopId");

-- CreateIndex
CREATE INDEX "WebhookEndpoint_shopId_idx" ON "WebhookEndpoint"("shopId");

-- CreateIndex
CREATE INDEX "WebhookDelivery_status_nextAttemptAt_idx" ON "WebhookDelivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_endpointId_createdAt_idx" ON "WebhookDelivery"("endpointId", "createdAt");

-- CreateIndex
CREATE INDEX "Appointment_shopId_updatedAt_idx" ON "Appointment"("shopId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Appointment_shopId_externalId_key" ON "Appointment"("shopId", "externalId");

-- CreateIndex
CREATE INDEX "Client_shopId_updatedAt_idx" ON "Client"("shopId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Client_shopId_externalId_key" ON "Client"("shopId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "Professional_shopId_externalId_key" ON "Professional"("shopId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "Service_shopId_externalId_key" ON "Service"("shopId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "TimeBlock_professionalId_externalId_key" ON "TimeBlock"("professionalId", "externalId");

-- ─────────────────────────────────────────────────────────────────────────────
-- Webhooks por trigger
--
-- Los eventos los crea la base de datos y no la aplicación: hay muchos caminos que cambian
-- una cita (WhatsApp, panel, sala de espera, API, crons) y uno olvidado sería un evento que
-- el sistema de la clínica nunca recibe. Aquí no se olvida ninguno.
--
-- Solo se encola el aviso (tipo + id). El cuerpo se construye al enviarlo, con el estado
-- vigente: un reintento horas después no manda datos viejos.
--
-- `iaeva.source` lo fija la API pública en su transacción (`set_config(..., true)`), para
-- que el integrador pueda ignorar los cambios que hizo él mismo.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION iaeva_enqueue_webhook(
  p_shop text, p_event text, p_rtype text, p_rid text, p_source text
) RETURNS void AS $$
BEGIN
  INSERT INTO "WebhookDelivery" ("shopId", "endpointId", "eventType", "resourceType", "resourceId", "source")
  SELECT p_shop, e.id, p_event, p_rtype, p_rid, p_source
  FROM "WebhookEndpoint" e
  WHERE e."shopId" = p_shop
    AND e.active
    AND e."disabledAt" IS NULL
    AND (cardinality(e.events) = 0
         OR p_event = ANY (e.events)
         OR (split_part(p_event, '.', 1) || '.*') = ANY (e.events));
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION iaeva_appointment_webhook() RETURNS trigger AS $$
DECLARE
  ev text;
  src text := nullif(current_setting('iaeva.source', true), '');
BEGIN
  IF TG_OP = 'INSERT' THEN
    ev := 'appointment.created';
    src := coalesce(src, NEW.source);
  ELSIF NEW.status = 'CANCELLED' AND OLD.status <> 'CANCELLED' THEN
    ev := 'appointment.cancelled';
  ELSIF NEW."startTime" <> OLD."startTime" OR NEW."professionalId" <> OLD."professionalId" THEN
    ev := 'appointment.rescheduled';
  ELSIF NEW.status <> OLD.status
     OR NEW."serviceId" <> OLD."serviceId"
     OR NEW."endTime" <> OLD."endTime"
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW."externalId" IS DISTINCT FROM OLD."externalId"
     OR NEW."clientId" IS DISTINCT FROM OLD."clientId" THEN
    ev := 'appointment.updated';
  ELSE
    -- Marcas de recordatorio, pagos y demás: no interesan fuera.
    RETURN NEW;
  END IF;

  PERFORM iaeva_enqueue_webhook(NEW."shopId", ev, 'appointment', NEW.id, src);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER appointment_webhook
AFTER INSERT OR UPDATE ON "Appointment"
FOR EACH ROW EXECUTE FUNCTION iaeva_appointment_webhook();

CREATE OR REPLACE FUNCTION iaeva_client_webhook() RETURNS trigger AS $$
DECLARE
  src text := nullif(current_setting('iaeva.source', true), '');
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM iaeva_enqueue_webhook(NEW."shopId", 'patient.created', 'patient', NEW.id, src);
  ELSIF NEW.name IS DISTINCT FROM OLD.name
     OR NEW."phoneNumber" <> OLD."phoneNumber"
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.preferences IS DISTINCT FROM OLD.preferences
     OR NEW."externalId" IS DISTINCT FROM OLD."externalId"
     OR NEW."isActive" <> OLD."isActive" THEN
    PERFORM iaeva_enqueue_webhook(NEW."shopId", 'patient.updated', 'patient', NEW.id, src);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER client_webhook
AFTER INSERT OR UPDATE ON "Client"
FOR EACH ROW EXECUTE FUNCTION iaeva_client_webhook();
