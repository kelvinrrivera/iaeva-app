-- DEF-002: dinero en unidades menores (enteros) en vez de Float.
--
-- Un `double precision` no representa exactamente los decimales de base 10, y el error se
-- acumula al sumar líneas de factura hasta que el total no coincide con sus partes.
--
-- La conversión se hace con CAST a `numeric` ANTES de multiplicar: `numeric` es decimal
-- exacto en PostgreSQL, así que `ROUND(precio::numeric * 100)` no hereda el error binario
-- que sí tendría `ROUND(precio * 100)` en coma flotante.
--
-- Se asume exponente 2 (RD$, la moneda de los datos actuales). Las monedas sin fracción
-- (CLP, PYG) requieren exponente 0; hoy no hay filas con esas monedas, y el código de
-- aplicación ya lo distingue con `currencyDecimals`.

-- ── Service.price → priceMinor ──────────────────────────────────────────────
ALTER TABLE "Service" ADD COLUMN "priceMinor" INTEGER;
UPDATE "Service" SET "priceMinor" = ROUND("price"::numeric * 100)::integer;
ALTER TABLE "Service" ALTER COLUMN "priceMinor" SET NOT NULL;
ALTER TABLE "Service" DROP COLUMN "price";

-- ── Appointment.paidAmount → paidAmountMinor ────────────────────────────────
ALTER TABLE "Appointment" ADD COLUMN "paidAmountMinor" INTEGER;
UPDATE "Appointment"
   SET "paidAmountMinor" = ROUND("paidAmount"::numeric * 100)::integer
 WHERE "paidAmount" IS NOT NULL;
ALTER TABLE "Appointment" DROP COLUMN "paidAmount";

-- ── Client.debtAmount → debtAmountMinor ─────────────────────────────────────
ALTER TABLE "Client" ADD COLUMN "debtAmountMinor" INTEGER NOT NULL DEFAULT 0;
UPDATE "Client" SET "debtAmountMinor" = ROUND("debtAmount"::numeric * 100)::integer;
ALTER TABLE "Client" DROP COLUMN "debtAmount";

-- ── AppointmentService.price → priceMinor ───────────────────────────────────
ALTER TABLE "AppointmentService" ADD COLUMN "priceMinor" INTEGER;
UPDATE "AppointmentService" SET "priceMinor" = ROUND("price"::numeric * 100)::integer;
ALTER TABLE "AppointmentService" ALTER COLUMN "priceMinor" SET NOT NULL;
ALTER TABLE "AppointmentService" DROP COLUMN "price";

-- ── MembershipPlan.price → priceMinor ───────────────────────────────────────
ALTER TABLE "MembershipPlan" ADD COLUMN "priceMinor" INTEGER;
UPDATE "MembershipPlan" SET "priceMinor" = ROUND("price"::numeric * 100)::integer;
ALTER TABLE "MembershipPlan" ALTER COLUMN "priceMinor" SET NOT NULL;
ALTER TABLE "MembershipPlan" DROP COLUMN "price";

-- Un precio negativo no es un importe: es un error de datos o de cálculo.
ALTER TABLE "Service" ADD CONSTRAINT "Service_price_non_negative"
    CHECK ("priceMinor" >= 0);
ALTER TABLE "AppointmentService" ADD CONSTRAINT "AppointmentService_price_non_negative"
    CHECK ("priceMinor" >= 0);
ALTER TABLE "MembershipPlan" ADD CONSTRAINT "MembershipPlan_price_non_negative"
    CHECK ("priceMinor" >= 0);
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_paid_non_negative"
    CHECK ("paidAmountMinor" IS NULL OR "paidAmountMinor" >= 0);
