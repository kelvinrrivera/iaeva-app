-- T29: interruptores de emergencia por función, mercado y clínica.

CREATE TABLE "KillSwitch" (
    "id" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "scopeKind" TEXT NOT NULL,
    "scopeValue" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "reason" TEXT NOT NULL,
    "activatedBy" TEXT NOT NULL,
    "activatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deactivatedBy" TEXT,
    "deactivatedAt" TIMESTAMP(3),
    "deactivationReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KillSwitch_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "KillSwitch_active_feature_idx" ON "KillSwitch"("active", "feature");
CREATE INDEX "KillSwitch_feature_scopeKind_scopeValue_idx"
    ON "KillSwitch"("feature", "scopeKind", "scopeValue");

-- Un solo interruptor ACTIVO por función y ámbito.
--
-- Índice PARCIAL: los desactivados pueden coexistir —son el historial de incidentes— y
-- activar dos veces el mismo durante una emergencia no crea filas duplicadas. Con un
-- UNIQUE normal habría que borrar el historial para poder volver a activar.
--
-- `COALESCE` porque el ámbito global tiene `scopeValue` nulo, y en PostgreSQL dos NULL no
-- se consideran iguales: sin esto, dos interruptores globales de la misma función
-- convivirían.
CREATE UNIQUE INDEX "KillSwitch_one_active_per_scope"
    ON "KillSwitch"("feature", "scopeKind", COALESCE("scopeValue", ''))
    WHERE "active" = true;

-- Un interruptor sin motivo no se puede revisar: nadie sabría cuándo quitarlo.
ALTER TABLE "KillSwitch" ADD CONSTRAINT "KillSwitch_reason_not_empty"
    CHECK (length(trim("reason")) > 0);

-- Y desactivar exige constancia de quién y por qué: reanudar tras un incidente es una
-- decisión tan seria como pararlo.
ALTER TABLE "KillSwitch" ADD CONSTRAINT "KillSwitch_deactivation_documented"
    CHECK ("active" = true OR ("deactivatedBy" IS NOT NULL AND "deactivationReason" IS NOT NULL));
