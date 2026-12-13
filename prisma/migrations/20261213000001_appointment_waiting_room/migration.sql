-- Sala de espera: llegada del paciente y llamada a consulta.
--
-- Columnas nuevas y vacías: no cambian ninguna cita existente.

ALTER TABLE "Appointment" ADD COLUMN "arrivedAt" TIMESTAMP(3);
ALTER TABLE "Appointment" ADD COLUMN "calledAt" TIMESTAMP(3);
