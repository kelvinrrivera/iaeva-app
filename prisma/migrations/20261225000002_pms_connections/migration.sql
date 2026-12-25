-- Conexión directa con el programa de gestión de la clínica (Dentalink, Medilink). Solo añade tablas.
CREATE TABLE "PmsConnection" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "cancelStateIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "confirmStateIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "cancelStateId" INTEGER,
    "confirmStateId" INTEGER,
    "activatedAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "lastFarSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PmsConnection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PmsProfessional" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "professionalId" TEXT NOT NULL,
    "externalId" INTEGER NOT NULL,
    "branchId" INTEGER NOT NULL,
    "intervalMinutes" INTEGER NOT NULL DEFAULT 15,

    CONSTRAINT "PmsProfessional_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PmsAppointmentLink" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "externalId" INTEGER,
    "staleExternalId" INTEGER,
    "patientExternalId" INTEGER,
    "pushedProfessionalId" TEXT,
    "pushedChairId" INTEGER,
    "pushedStart" TIMESTAMP(3),
    "pushedMinutes" INTEGER,
    "pushedStatus" TEXT,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PmsAppointmentLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PmsConnection_shopId_key" ON "PmsConnection"("shopId");

CREATE UNIQUE INDEX "PmsProfessional_professionalId_key" ON "PmsProfessional"("professionalId");

CREATE UNIQUE INDEX "PmsProfessional_connectionId_externalId_branchId_key" ON "PmsProfessional"("connectionId", "externalId", "branchId");

CREATE UNIQUE INDEX "PmsAppointmentLink_appointmentId_key" ON "PmsAppointmentLink"("appointmentId");

CREATE INDEX "PmsAppointmentLink_connectionId_state_nextAttemptAt_idx" ON "PmsAppointmentLink"("connectionId", "state", "nextAttemptAt");

CREATE INDEX "PmsAppointmentLink_connectionId_pushedStart_idx" ON "PmsAppointmentLink"("connectionId", "pushedStart");

ALTER TABLE "PmsConnection" ADD CONSTRAINT "PmsConnection_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PmsProfessional" ADD CONSTRAINT "PmsProfessional_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "PmsConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PmsProfessional" ADD CONSTRAINT "PmsProfessional_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "Professional"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PmsAppointmentLink" ADD CONSTRAINT "PmsAppointmentLink_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "PmsConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Como el resto de tablas (20261222000001_rls_lockdown): cerradas a la API de Supabase.
ALTER TABLE "PmsConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PmsProfessional" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PmsAppointmentLink" ENABLE ROW LEVEL SECURITY;
