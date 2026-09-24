-- T36: casos administrativos y bandeja de pendientes.
--
-- Un «caso» es una gestión pendiente sobre un paciente: reserva incompleta,
-- reprogramación sin cerrar, contacto tras ausencia. No es un CRM paralelo: reutiliza
-- Shop, Client y Appointment.
--
-- `revision` implementa control de concurrencia optimista. Reclamar un caso exige la
-- revisión que se leyó, de modo que veinte personas pulsando «atender» a la vez producen
-- UN ganador y diecinueve conflictos explícitos — no veinte confirmaciones sobre el mismo
-- caso, que es como dos recepcionistas acaban llamando al mismo paciente.

CREATE TABLE "AdministrativeCase" (
    "id"             TEXT NOT NULL,
    "shopId"         TEXT NOT NULL,
    "clientId"       TEXT,
    "appointmentId"  TEXT,
    "conversationId" TEXT,
    "type"           TEXT NOT NULL,
    "status"         TEXT NOT NULL DEFAULT 'open',
    "assigneeId"     TEXT,
    "nextAction"     TEXT,
    "reasonCode"     TEXT,
    "dueAt"          TIMESTAMP(3),
    "revision"       INTEGER NOT NULL DEFAULT 0,
    "resolvedAt"     TIMESTAMP(3),
    "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"      TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdministrativeCase_pkey" PRIMARY KEY ("id")
);

-- Consulta principal de la bandeja: pendientes por vencimiento.
CREATE INDEX "AdministrativeCase_shopId_status_dueAt_idx"
  ON "AdministrativeCase"("shopId", "status", "dueAt");

-- «Mis casos» por responsable.
CREATE INDEX "AdministrativeCase_shopId_assigneeId_status_idx"
  ON "AdministrativeCase"("shopId", "assigneeId", "status");

ALTER TABLE "AdministrativeCase" ADD CONSTRAINT "AdministrativeCase_shopId_fkey"
  FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
