-- CreateEnum
CREATE TYPE "ProspectingMode" AS ENUM ('ON', 'PAUSED', 'OFF');

-- CreateTable
CREATE TABLE "ProspectingControl" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "mode" "ProspectingMode" NOT NULL DEFAULT 'OFF',
    "modeReason" TEXT,
    "countries" TEXT[] DEFAULT ARRAY['MX', 'CO', 'CL', 'AR', 'PE']::TEXT[],
    "monthlyBudgetUsd" INTEGER NOT NULL DEFAULT 100,
    "dailyCapMax" INTEGER NOT NULL DEFAULT 150,
    "trialActivationEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProspectingControl_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProspectEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "detail" TEXT,
    "actor" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProspectEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProspectEvent_createdAt_idx" ON "ProspectEvent"("createdAt");


-- Sin acceso desde el cliente de Supabase: solo el servidor (Prisma).
ALTER TABLE "ProspectingControl" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProspectEvent" ENABLE ROW LEVEL SECURITY;
