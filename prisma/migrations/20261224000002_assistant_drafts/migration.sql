-- Modo de aprobación: el asistente prepara la respuesta y una persona la envía.
-- Apagado por defecto: ninguna clínica cambia de comportamiento con esta migración.
ALTER TABLE "Shop" ADD COLUMN "assistantSupervised" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "AssistantDraft" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "sentBody" TEXT,
    "interactive" JSONB,
    "actions" JSONB NOT NULL DEFAULT '[]',
    "state" JSONB NOT NULL DEFAULT '{}',
    "dropped" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "failureReason" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "turnStartedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AssistantDraft_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AssistantDraft_shopId_status_idx" ON "AssistantDraft"("shopId", "status");
CREATE INDEX "AssistantDraft_conversationId_status_idx" ON "AssistantDraft"("conversationId", "status");
CREATE INDEX "AssistantDraft_createdAt_idx" ON "AssistantDraft"("createdAt");

ALTER TABLE "AssistantDraft" ADD CONSTRAINT "AssistantDraft_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Como el resto de tablas (20261222000001_rls_lockdown): cerrada a la API de Supabase.
ALTER TABLE "AssistantDraft" ENABLE ROW LEVEL SECURITY;
