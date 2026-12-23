-- Reserva online: los códigos por WhatsApp de la reserva pública comparten tabla con los
-- del inicio de sesión. Se distinguen por "purpose" y llevan la clínica que los envía.
ALTER TABLE "OtpCode" ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'login';
ALTER TABLE "OtpCode" ADD COLUMN "shopId" TEXT;

ALTER TABLE "OtpCode"
  ADD CONSTRAINT "OtpCode_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "OtpCode_shopId_phoneNumber_purpose_createdAt_idx"
  ON "OtpCode"("shopId", "phoneNumber", "purpose", "createdAt");
