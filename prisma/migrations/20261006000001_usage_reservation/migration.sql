-- T14 / BILL-04 — Reserva atómica de cuota.

CREATE TABLE "UsageReservation" (
    "id"          TEXT NOT NULL,
    "shopId"      TEXT NOT NULL,
    "month"       TEXT NOT NULL,
    "kind"        TEXT NOT NULL,
    "operationId" TEXT,
    "reservedAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "committedAt" TIMESTAMP(3),
    "releasedAt"  TIMESTAMP(3),
    "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UsageReservation_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "UsageReservation"
    ADD CONSTRAINT "UsageReservation_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "UsageReservation_shopId_month_kind_idx"
    ON "UsageReservation"("shopId", "month", "kind");

CREATE INDEX "UsageReservation_shopId_operationId_idx"
    ON "UsageReservation"("shopId", "operationId");

-- Idempotencia: la misma operación no consume dos unidades.
--
-- Índice parcial porque `operationId` es opcional: en PostgreSQL dos NULL no colisionan,
-- así que sin el WHERE las reservas sin id se bloquearían entre sí.
CREATE UNIQUE INDEX "UsageReservation_operation_unique"
    ON "UsageReservation"("shopId", "operationId")
    WHERE "operationId" IS NOT NULL;

-- Una reserva no puede estar confirmada y soltada a la vez: son estados excluyentes, y
-- tenerlos ambos significaría que la unidad se contó y se descontó sin saber cuál ganó.
ALTER TABLE "UsageReservation"
    ADD CONSTRAINT "UsageReservation_not_both_outcomes"
    CHECK ("committedAt" IS NULL OR "releasedAt" IS NULL);

-- Los contadores no pueden ser negativos. `releaseUsage` usa GREATEST(…, 0), pero la
-- barrera también vive aquí: un contador negativo haría que la cuota pareciera infinita.
ALTER TABLE "UsageStats"
    ADD CONSTRAINT "UsageStats_counters_not_negative"
    CHECK (
      "whatsappMessagesSent" >= 0
      AND "appointmentsCreated" >= 0
      AND "professionalsCount" >= 0
    );
