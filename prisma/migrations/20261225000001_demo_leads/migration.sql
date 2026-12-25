-- Leads de la demo guiada de IAEVA (/admin/leads). Solo añade tablas.
CREATE TABLE "DemoLead" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "contactName" TEXT,
    "country" TEXT,
    "clinicName" TEXT,
    "locations" INTEGER,
    "website" TEXT,
    "noWebsite" BOOLEAN NOT NULL DEFAULT false,
    "currentSystem" TEXT,
    "message" TEXT,
    "source" TEXT,
    "stage" TEXT NOT NULL DEFAULT 'CONTACT',
    "lostReason" TEXT,
    "nextStep" TEXT,
    "nextStepAt" DATE,
    "appointmentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DemoLead_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DemoLeadEvent" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DemoLeadEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DemoLead_phone_key" ON "DemoLead"("phone");
CREATE INDEX "DemoLead_stage_updatedAt_idx" ON "DemoLead"("stage", "updatedAt");
CREATE INDEX "DemoLead_appointmentId_idx" ON "DemoLead"("appointmentId");
CREATE INDEX "DemoLeadEvent_leadId_createdAt_idx" ON "DemoLeadEvent"("leadId", "createdAt");

ALTER TABLE "DemoLead" ADD CONSTRAINT "DemoLead_appointmentId_fkey"
    FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DemoLeadEvent" ADD CONSTRAINT "DemoLeadEvent_leadId_fkey"
    FOREIGN KEY ("leadId") REFERENCES "DemoLead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Como el resto de tablas (20261222000001_rls_lockdown): cerradas a la API de Supabase.
ALTER TABLE "DemoLead" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DemoLeadEvent" ENABLE ROW LEVEL SECURITY;
