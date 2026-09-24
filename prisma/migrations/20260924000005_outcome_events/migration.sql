-- T42 — Eventos de resultado con origen verificable y correcciones auditadas.

CREATE TABLE "OutcomeEvent" (
    "id"               TEXT NOT NULL,
    "shopId"           TEXT NOT NULL,
    "kind"             TEXT NOT NULL,
    "sourceType"       TEXT NOT NULL,
    "sourceId"         TEXT NOT NULL,
    "occurredAt"       TIMESTAMP(3) NOT NULL,
    "amountMinor"      INTEGER,
    "currency"         TEXT,
    "costMinor"        INTEGER,
    "correctedAt"      TIMESTAMP(3),
    "correctionReason" TEXT,
    "correctedBy"      TEXT,
    "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OutcomeEvent_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "OutcomeEvent"
    ADD CONSTRAINT "OutcomeEvent_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Un hecho por origen y tipo: un mensaje repetido no cuenta dos veces.
CREATE UNIQUE INDEX "OutcomeEvent_shopId_kind_sourceType_sourceId_key"
    ON "OutcomeEvent"("shopId", "kind", "sourceType", "sourceId");

CREATE INDEX "OutcomeEvent_shopId_kind_occurredAt_idx"
    ON "OutcomeEvent"("shopId", "kind", "occurredAt");

CREATE INDEX "OutcomeEvent_shopId_occurredAt_idx"
    ON "OutcomeEvent"("shopId", "occurredAt");

-- Una corrección dice por qué y quién. Anular sin motivo es perder el dato en silencio.
ALTER TABLE "OutcomeEvent"
    ADD CONSTRAINT "OutcomeEvent_correction_has_reason"
    CHECK (
      "correctedAt" IS NULL
      OR ("correctionReason" IS NOT NULL AND length(trim("correctionReason")) > 0
          AND "correctedBy" IS NOT NULL)
    );

-- Un importe cobrado no puede ser negativo: un reembolso corrige el evento original,
-- no se registra como un cobro en negativo que cuadre por casualidad.
ALTER TABLE "OutcomeEvent"
    ADD CONSTRAINT "OutcomeEvent_amount_not_negative"
    CHECK ("amountMinor" IS NULL OR "amountMinor" >= 0);

-- Un importe exige moneda. Sin ella, sumar eventos de dos países da un número inventado.
ALTER TABLE "OutcomeEvent"
    ADD CONSTRAINT "OutcomeEvent_amount_has_currency"
    CHECK ("amountMinor" IS NULL OR "currency" IS NOT NULL);
