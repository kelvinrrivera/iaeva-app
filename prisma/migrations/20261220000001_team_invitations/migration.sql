-- Invitaciones de equipo por enlace, WhatsApp o email. Solo añade columnas opcionales.
ALTER TABLE "Invitation" ADD COLUMN "name" TEXT;
ALTER TABLE "Invitation" ADD COLUMN "phone" TEXT;
ALTER TABLE "Invitation" ADD COLUMN "invitedById" TEXT;
ALTER TABLE "Invitation" ADD COLUMN "lastChannel" TEXT;
ALTER TABLE "Invitation" ADD COLUMN "lastSentAt" TIMESTAMP(3);
ALTER TABLE "Invitation" ADD COLUMN "revokedAt" TIMESTAMP(3);
ALTER TABLE "Invitation" ADD COLUMN "acceptedAt" TIMESTAMP(3);
ALTER TABLE "Invitation" ADD COLUMN "acceptedByUserId" TEXT;

-- CreateIndex
CREATE INDEX "Invitation_shopId_isUsed_idx" ON "Invitation"("shopId", "isUsed");
