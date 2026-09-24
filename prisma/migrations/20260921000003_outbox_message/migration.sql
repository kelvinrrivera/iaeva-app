-- T15: outbox de mensajes salientes (MSG-01, MSG-03, MSG-04).
--
-- Antes, `sendWhatsAppMessage` llamaba al proveedor directamente desde la petición. Si el
-- proceso moría entre la acción de negocio y el envío, el mensaje se perdía en silencio:
-- no quedaba constancia de que debía salir. Y si el proveedor aceptaba pero se perdía el
-- ACK, no había forma de saber si había llegado.
--
-- Con esta tabla, la intención de enviar se persiste en la MISMA transacción que el
-- negocio: si se confirmó la cita, el aviso existe; si la cita falló, no queda un aviso
-- huérfano prometiendo algo que no ocurrió.
--
-- El estado `unknown` es deliberado: un ACK perdido NO se marca como entregado ni se
-- reenvía a ciegas (duplicaría el mensaje al paciente si el primero sí llegó). La
-- incertidumbre queda visible para conciliarla por receipt.

CREATE TABLE "OutboxMessage" (
    "id"                TEXT NOT NULL,
    "shopId"            TEXT NOT NULL,
    "channel"           TEXT NOT NULL,
    "recipient"         TEXT NOT NULL,
    "purpose"           TEXT NOT NULL,
    "dedupKey"          TEXT NOT NULL,
    "payload"           JSONB NOT NULL,
    "status"            TEXT NOT NULL DEFAULT 'pending',
    "attempts"          INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt"     TIMESTAMP(3),
    "leaseOwner"        TEXT,
    "leaseExpiresAt"    TIMESTAMP(3),
    "providerMessageId" TEXT,
    "lastError"         TEXT,
    "sentAt"            TIMESTAMP(3),
    "createdAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"         TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutboxMessage_pkey" PRIMARY KEY ("id")
);

-- Un reintento del worker no puede duplicar el mensaje al paciente.
CREATE UNIQUE INDEX "OutboxMessage_shopId_dedupKey_key"
  ON "OutboxMessage"("shopId", "dedupKey");

-- Consulta del worker: pendientes cuyo backoff ya venció.
CREATE INDEX "OutboxMessage_status_nextAttemptAt_idx"
  ON "OutboxMessage"("status", "nextAttemptAt");

ALTER TABLE "OutboxMessage" ADD CONSTRAINT "OutboxMessage_shopId_fkey"
  FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
