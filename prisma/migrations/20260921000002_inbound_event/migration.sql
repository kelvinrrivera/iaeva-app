-- T15: bandeja de eventos entrantes de proveedor (MSG-01, MSG-02).
--
-- Antes no existía: el webhook de WhatsApp procesaba todo de forma síncrona —descargar
-- audio, transcribir, llamar al LLM, enviar— y solo entonces respondía 200, sin registrar
-- el evento ni deduplicar por identificador.
--
-- Meta reintenta la entrega si no recibe 200 dentro de su ventana. Con una transcripción
-- lenta o un LLM tardando, el MISMO mensaje se procesaba varias veces: respuestas
-- duplicadas al paciente, modelo pagado dos veces y reservas intentadas más de una vez.
--
-- La clave única incluye tenant y cuenta de proveedor: dos clínicas pueden recibir
-- identificadores que colisionen entre sí.
--
-- No se guarda el cuerpo del mensaje: es dato de paciente y para deduplicar basta el
-- identificador del proveedor.

CREATE TABLE "InboundEvent" (
    "id"                TEXT NOT NULL,
    "provider"          TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "eventId"           TEXT NOT NULL,
    "shopId"            TEXT NOT NULL,
    "status"            TEXT NOT NULL DEFAULT 'pending',
    "attempts"          INTEGER NOT NULL DEFAULT 0,
    "leaseOwner"        TEXT,
    "leaseExpiresAt"    TIMESTAMP(3),
    "lastError"         TEXT,
    "processedAt"       TIMESTAMP(3),
    "createdAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"         TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InboundEvent_pkey" PRIMARY KEY ("id")
);

-- Deduplicación: el reintento de un proveedor debe chocar aquí, no crear otra fila.
CREATE UNIQUE INDEX "InboundEvent_provider_providerAccountId_eventId_shopId_key"
  ON "InboundEvent"("provider", "providerAccountId", "eventId", "shopId");

-- Consulta del worker: pendientes o con lease vencido.
CREATE INDEX "InboundEvent_status_leaseExpiresAt_idx"
  ON "InboundEvent"("status", "leaseExpiresAt");

ALTER TABLE "InboundEvent" ADD CONSTRAINT "InboundEvent_shopId_fkey"
  FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
