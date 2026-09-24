-- T43 — Incidentes de canal oficial de WhatsApp.
--
-- Un incidente se abre por causa, no por consulta, y se cierra con evidencia.

CREATE TABLE "ChannelIncident" (
    "id"            TEXT NOT NULL,
    "shopId"        TEXT NOT NULL,
    "cause"         TEXT NOT NULL,
    "severity"      TEXT NOT NULL,
    "phoneNumberId" TEXT,
    "displayPhone"  TEXT,
    "action"        TEXT NOT NULL,
    "detail"        TEXT,
    "occurrences"   INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt"    TIMESTAMP(3),
    "resolvedBy"    TEXT,
    "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"     TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelIncident_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "ChannelIncident"
    ADD CONSTRAINT "ChannelIncident_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "ChannelIncident_shopId_resolvedAt_idx"
    ON "ChannelIncident"("shopId", "resolvedAt");

CREATE INDEX "ChannelIncident_resolvedAt_severity_idx"
    ON "ChannelIncident"("resolvedAt", "severity");

-- Un solo incidente ABIERTO por clínica, causa y número.
--
-- Índice parcial y no `UNIQUE(shopId, cause, phoneNumberId, resolvedAt)`: con `resolvedAt`
-- dentro, dos filas abiertas (ambas NULL) no colisionarían en PostgreSQL —NULL nunca es
-- igual a NULL— que es exactamente lo que hay que impedir.
--
-- `COALESCE` porque `phoneNumberId` es opcional y, sin él, dos incidentes de transporte
-- caído sin número tampoco colisionarían por la misma razón.
CREATE UNIQUE INDEX "ChannelIncident_one_open_per_cause"
    ON "ChannelIncident"("shopId", "cause", COALESCE("phoneNumberId", ''))
    WHERE "resolvedAt" IS NULL;

-- Un incidente resuelto dice quién lo resolvió. Cerrar sin evidencia lo oculta.
ALTER TABLE "ChannelIncident"
    ADD CONSTRAINT "ChannelIncident_resolved_has_evidence"
    CHECK (
      "resolvedAt" IS NULL
      OR ("resolvedBy" IS NOT NULL AND length(trim("resolvedBy")) > 0)
    );
