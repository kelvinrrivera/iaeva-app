-- DEF-001: impedir doble reserva sobre el mismo hueco.
--
-- Antes de esta migración, "Appointment" solo tenía índices de rendimiento. La única
-- defensa contra solapes era un `findFirst` seguido de un `create` en el código de
-- aplicación, sin transacción ni bloqueo: un patrón "check-then-act" en el que cabe
-- cualquier número de peticiones entre la lectura y la escritura.
--
-- Medición real antes del cambio: 50 reservas concurrentes sobre un mismo hueco
-- produjeron 48 citas confirmadas. Ver docs/production/DEFECTS.md.
--
-- La base de datos es el único punto donde esta garantía se puede imponer de verdad,
-- porque hay cinco rutas distintas que crean citas.
--
-- Diseño, conforme a 01-ESPECIFICACION §6:
--   - Intervalo SEMIABIERTO [startTime, endTime): dos citas contiguas (09:00-09:30 y
--     09:30-10:00) NO se consideran solapadas.
--   - Alcance por profesional: dos profesionales pueden atender a la misma hora.
--   - Las canceladas se excluyen mediante predicado parcial: una cita cancelada libera
--     el hueco.

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "Appointment"
ADD CONSTRAINT "appointment_no_overlap"
EXCLUDE USING gist (
  "professionalId" WITH =,
  tsrange("startTime", "endTime", '[)') WITH &&
)
WHERE ("status" <> 'CANCELLED');
