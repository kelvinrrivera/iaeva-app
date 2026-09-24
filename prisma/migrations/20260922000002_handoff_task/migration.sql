-- T37: traspaso humano con estados separados (solicitado/asignado/aceptado/resuelto).
-- Una alerta emitida no cuenta como atención aceptada.
CREATE TABLE "HandoffTask" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "caseId" TEXT,
    "conversationId" TEXT,
    "clientId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "reasonCode" TEXT,
    "assigneeId" TEXT,
    "acceptedById" TEXT,
    "assignedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "escalationCount" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HandoffTask_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "HandoffTask_shopId_status_dueAt_idx" ON "HandoffTask"("shopId", "status", "dueAt");
CREATE INDEX "HandoffTask_shopId_assigneeId_status_idx" ON "HandoffTask"("shopId", "assigneeId", "status");
CREATE INDEX "HandoffTask_shopId_conversationId_idx" ON "HandoffTask"("shopId", "conversationId");

ALTER TABLE "HandoffTask" ADD CONSTRAINT "HandoffTask_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Invariante: solo un estado `accepted` lleva responsable confirmado, y todo `accepted`
-- lo tiene. Impide que una fila quede "aceptada" sin nadie detrás.
ALTER TABLE "HandoffTask" ADD CONSTRAINT "HandoffTask_accepted_has_owner"
    CHECK (("status" <> 'accepted') OR ("acceptedById" IS NOT NULL));
