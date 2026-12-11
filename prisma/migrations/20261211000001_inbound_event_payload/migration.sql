-- T15 — Recuperación de eventos entrantes.
--
-- El webhook registraba el evento para deduplicar, pero no guardaba su contenido: si la
-- función moría a mitad, no había con qué reprocesar el mensaje. `payload` guarda el
-- `value` del cambio de Meta **solo mientras el evento está sin resolver**; se borra al
-- procesarlo o al darlo por muerto (lib/messaging/inbox.ts).

ALTER TABLE "InboundEvent" ADD COLUMN "payload" JSONB;

-- Las filas anteriores se procesaron de forma síncrona por el código viejo, que nunca las
-- marcaba. No tienen contenido, así que no se pueden reprocesar: se cierran como
-- procesadas para que el cron nuevo no las tome por mensajes perdidos ni abra un caso
-- por cada una.
UPDATE "InboundEvent"
   SET "status" = 'processed',
       "processedAt" = COALESCE("processedAt", "updatedAt")
 WHERE "status" IN ('pending', 'leased')
   AND "payload" IS NULL;
