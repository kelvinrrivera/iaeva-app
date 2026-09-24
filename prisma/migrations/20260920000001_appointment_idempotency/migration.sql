-- BOOK-02: idempotencia de reservas.
--
-- Repetir la misma petición de reserva (reintento de red, doble clic, reentrega de un
-- webhook) no debe crear una segunda cita. Sin esta clave, la única defensa era la
-- restricción de solape, que cubre el mismo hueco pero no distingue "reintento" de
-- "segunda reserva legítima".
--
-- La unicidad es POR TENANT: dos clínicas distintas pueden generar la misma clave sin
-- colisionar entre ellas.
--
-- Nullable a propósito: las citas existentes y las creadas por vías que aún no aportan
-- clave (p. ej. sincronización de Google Calendar) quedan fuera del índice. En PostgreSQL
-- los NULL no colisionan en un índice único, así que múltiples filas sin clave conviven.

ALTER TABLE "Appointment" ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "Appointment_shopId_idempotencyKey_key"
  ON "Appointment"("shopId", "idempotencyKey");
