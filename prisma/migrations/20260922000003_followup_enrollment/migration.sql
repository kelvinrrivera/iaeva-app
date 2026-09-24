-- T38: seguimientos administrativos versionados.
CREATE TABLE "FollowupEnrollment" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "clientId" TEXT,
    "conversationId" TEXT,
    "journey" TEXT NOT NULL,
    "journeyVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "stopReason" TEXT,
    "contactsSent" INTEGER NOT NULL DEFAULT 0,
    "lastContactAt" TIMESTAMP(3),
    "nextContactAt" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 0,
    "stoppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FollowupEnrollment_pkey" PRIMARY KEY ("id")
);

-- Un caso no se inscribe dos veces en el mismo recorrido: la unicidad hace idempotente
-- la inscripción sin depender de que quien llama compruebe antes.
CREATE UNIQUE INDEX "FollowupEnrollment_shopId_caseId_journey_key"
    ON "FollowupEnrollment"("shopId", "caseId", "journey");
CREATE INDEX "FollowupEnrollment_shopId_status_nextContactAt_idx"
    ON "FollowupEnrollment"("shopId", "status", "nextContactAt");
CREATE INDEX "FollowupEnrollment_shopId_clientId_status_idx"
    ON "FollowupEnrollment"("shopId", "clientId", "status");

ALTER TABLE "FollowupEnrollment" ADD CONSTRAINT "FollowupEnrollment_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- El límite de staging vive también en la base: ninguna fila puede superar dos contactos,
-- aunque un error de código lo intentara.
ALTER TABLE "FollowupEnrollment" ADD CONSTRAINT "FollowupEnrollment_max_contacts"
    CHECK ("contactsSent" >= 0 AND "contactsSent" <= 2);
