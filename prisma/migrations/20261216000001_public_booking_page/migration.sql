-- Página pública de reservas y widget para la web de la clínica.
--
-- `bookingSlug` es la dirección pública (app.iaeva.com/c/<slug>). Apagada por defecto:
-- la clínica la activa desde el panel cuando ha revisado servicios y horarios.

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "bookingSlug" TEXT,
ADD COLUMN IF NOT EXISTS "bookingPageEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "bookingAccentColor" TEXT,
ADD COLUMN IF NOT EXISTS "bookingMinNoticeMinutes" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN IF NOT EXISTS "bookingHorizonDays" INTEGER NOT NULL DEFAULT 60;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Shop_bookingSlug_key" ON "Shop"("bookingSlug");
