◇ injected env (41) from .env.local // tip: ⌘ suppress logs { quiet: true }
-- CreateEnum
CREATE TYPE "ProspectStatus" AS ENUM ('NEW', 'INELIGIBLE', 'QUEUED', 'IN_SEQUENCE', 'REPLIED', 'TRIAL', 'PAYING', 'DONE', 'SUPPRESSED');

-- CreateEnum
CREATE TYPE "ProspectDirection" AS ENUM ('OUT', 'IN');

-- CreateEnum
CREATE TYPE "ProspectMessageStatus" AS ENUM ('RESERVED', 'SENT', 'BOUNCED', 'COMPLAINED', 'FAILED', 'RECEIVED');

-- CreateEnum
CREATE TYPE "ProspectSuppressionKind" AS ENUM ('EMAIL', 'EMAIL_DOMAIN', 'WEB_DOMAIN');

-- CreateEnum
CREATE TYPE "ProspectSpendProvider" AS ENUM ('DATAFORSEO', 'OPENAI');

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "acquisitionRef" TEXT;

-- CreateTable
CREATE TABLE "ProspectClinic" (
    "id" TEXT NOT NULL,
    "placeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "website" TEXT,
    "webDomain" TEXT,
    "phone" TEXT,
    "rating" DOUBLE PRECISION,
    "reviewCount" INTEGER,
    "hasWhatsappLink" BOOLEAN NOT NULL DEFAULT false,
    "hasOnlineBooking" BOOLEAN NOT NULL DEFAULT false,
    "email" TEXT,
    "emailDomain" TEXT,
    "score" INTEGER NOT NULL DEFAULT 0,
    "status" "ProspectStatus" NOT NULL DEFAULT 'NEW',
    "sequenceStep" INTEGER NOT NULL DEFAULT 0,
    "nextSendAt" TIMESTAMP(3),
    "variantId" TEXT,
    "shopId" TEXT,
    "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProspectClinic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProspectMessage" (
    "id" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "direction" "ProspectDirection" NOT NULL,
    "step" INTEGER,
    "variantId" TEXT,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "resendId" TEXT,
    "status" "ProspectMessageStatus" NOT NULL,
    "classification" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "ProspectMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProspectSuppression" (
    "id" TEXT NOT NULL,
    "kind" "ProspectSuppressionKind" NOT NULL,
    "value" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProspectSuppression_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProspectVariant" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "angle" TEXT NOT NULL,
    "subjectTemplate" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sends" INTEGER NOT NULL DEFAULT 0,
    "trials" INTEGER NOT NULL DEFAULT 0,
    "paid" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ProspectVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProspectSpend" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "provider" "ProspectSpendProvider" NOT NULL,
    "usd" DECIMAL(10,4) NOT NULL DEFAULT 0,

    CONSTRAINT "ProspectSpend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopActivationEmail" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopActivationEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProspectClinic_placeId_key" ON "ProspectClinic"("placeId");

-- CreateIndex
CREATE UNIQUE INDEX "ProspectClinic_shopId_key" ON "ProspectClinic"("shopId");

-- CreateIndex
CREATE INDEX "ProspectClinic_status_nextSendAt_idx" ON "ProspectClinic"("status", "nextSendAt");

-- CreateIndex
CREATE INDEX "ProspectClinic_webDomain_idx" ON "ProspectClinic"("webDomain");

-- CreateIndex
CREATE INDEX "ProspectClinic_emailDomain_idx" ON "ProspectClinic"("emailDomain");

-- CreateIndex
CREATE UNIQUE INDEX "ProspectMessage_resendId_key" ON "ProspectMessage"("resendId");

-- CreateIndex
CREATE INDEX "ProspectMessage_status_sentAt_idx" ON "ProspectMessage"("status", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProspectMessage_clinicId_direction_step_key" ON "ProspectMessage"("clinicId", "direction", "step");

-- CreateIndex
CREATE UNIQUE INDEX "ProspectSuppression_kind_value_key" ON "ProspectSuppression"("kind", "value");

-- CreateIndex
CREATE UNIQUE INDEX "ProspectVariant_key_key" ON "ProspectVariant"("key");

-- CreateIndex
CREATE UNIQUE INDEX "ProspectSpend_month_provider_key" ON "ProspectSpend"("month", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "ShopActivationEmail_shopId_step_key" ON "ShopActivationEmail"("shopId", "step");

-- AddForeignKey
ALTER TABLE "ProspectClinic" ADD CONSTRAINT "ProspectClinic_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProspectVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProspectMessage" ADD CONSTRAINT "ProspectMessage_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "ProspectClinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopActivationEmail" ADD CONSTRAINT "ShopActivationEmail_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Tablas del motor de prospección: RLS activado y sin políticas, para que la Data API de
-- Supabase (anon/authenticated) no pueda leerlas. Prisma se conecta como propietario y no
-- se ve afectado.
ALTER TABLE "ProspectClinic" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProspectMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProspectSuppression" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProspectVariant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProspectSpend" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ShopActivationEmail" ENABLE ROW LEVEL SECURITY;
