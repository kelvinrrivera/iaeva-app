-- Llenado de huecos automático: cola de adelanto, huecos liberados y ajustes por clínica.
--
-- Aditiva. Nada existente cambia de significado: las ofertas actuales siguen siendo de
-- lista de espera (kind = 'waitlist') y la cola de adelanto empieza vacía.

-- Cita: la persona pidió que le avisen si se libera un hueco antes.
ALTER TABLE "Appointment" ADD COLUMN IF NOT EXISTS "advanceOptIn" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "advanceOptInAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "Appointment_shopId_advanceOptIn_professionalId_startTime_idx"
    ON "Appointment"("shopId", "advanceOptIn", "professionalId", "startTime");

-- Ajustes de la clínica.
ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "gapFillEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "gapFillOfferTtlMinutes" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN IF NOT EXISTS "gapFillMinNoticeMinutes" INTEGER NOT NULL DEFAULT 120,
ADD COLUMN IF NOT EXISTS "gapFillMinGainMinutes" INTEGER NOT NULL DEFAULT 720;

-- Oferta: de lista de espera (entrada) o de adelanto (cita existente que se movería).
ALTER TABLE "SlotOffer" ALTER COLUMN "waitlistEntryId" DROP NOT NULL;
ALTER TABLE "SlotOffer" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'waitlist',
ADD COLUMN IF NOT EXISTS "sourceAppointmentId" TEXT,
ADD COLUMN IF NOT EXISTS "releaseId" TEXT,
ADD COLUMN IF NOT EXISTS "notifiedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "respondedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "SlotOffer_shopId_releaseId_idx" ON "SlotOffer"("shopId", "releaseId");
CREATE INDEX IF NOT EXISTS "SlotOffer_shopId_clientId_status_idx" ON "SlotOffer"("shopId", "clientId", "status");
-- Cada oferta apunta a lo suyo: una entrada de la lista o una cita a adelantar.
ALTER TABLE "SlotOffer" ADD CONSTRAINT "SlotOffer_kind_target" CHECK (
    ("kind" = 'waitlist' AND "waitlistEntryId" IS NOT NULL)
    OR ("kind" = 'advance' AND "sourceAppointmentId" IS NOT NULL)
);

-- Hueco liberado que el motor intenta llenar.
CREATE TABLE IF NOT EXISTS "SlotRelease" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "professionalId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "locationId" TEXT,
    "startTime" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "reason" TEXT NOT NULL,
    "sourceAppointmentId" TEXT,
    "filledVia" TEXT,
    "filledAppointmentId" TEXT,
    "valueMinor" INTEGER,
    "offersSent" INTEGER NOT NULL DEFAULT 0,
    "chainDepth" INTEGER NOT NULL DEFAULT 0,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SlotRelease_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SlotRelease_positive_duration" CHECK ("endTime" > "startTime")
);
CREATE INDEX IF NOT EXISTS "SlotRelease_status_startTime_idx" ON "SlotRelease"("status", "startTime");
CREATE INDEX IF NOT EXISTS "SlotRelease_shopId_createdAt_idx" ON "SlotRelease"("shopId", "createdAt");
-- Un solo intento abierto por hueco: dos cancelaciones del mismo hueco no duplican avisos.
CREATE UNIQUE INDEX IF NOT EXISTS "SlotRelease_one_open_per_slot"
    ON "SlotRelease"("shopId", "professionalId", "startTime") WHERE "status" = 'open';
ALTER TABLE "SlotRelease" ADD CONSTRAINT "SlotRelease_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
