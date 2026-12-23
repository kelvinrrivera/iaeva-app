-- Lectura de Google Calendar: de quién es el calendario conectado (NULL = de toda la
-- clínica), cuándo se leyó por última vez y por qué falló la última lectura.
ALTER TABLE "Shop" ADD COLUMN "googleCalendarProfessionalId" TEXT;
ALTER TABLE "Shop" ADD COLUMN "googleCalendarSyncedAt" TIMESTAMP(3);
ALTER TABLE "Shop" ADD COLUMN "googleCalendarSyncError" TEXT;
