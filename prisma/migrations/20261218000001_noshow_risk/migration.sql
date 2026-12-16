-- Riesgo de ausencia y confirmación del paciente.
ALTER TABLE "Appointment" ADD COLUMN "confirmationRequestedAt" TIMESTAMP(3);
ALTER TABLE "Appointment" ADD COLUMN "patientConfirmedAt" TIMESTAMP(3);
-- Momento en que pasó a CANCELLED: distingue la cancelación con aviso de la de última hora.
ALTER TABLE "Appointment" ADD COLUMN "cancelledAt" TIMESTAMP(3);

-- Asistente del dueño: gestionar la agenda escribiendo a IAEVA desde su WhatsApp.
-- Apagado por defecto: muchos dueños prueban el bot de pacientes desde su propio número.
ALTER TABLE "Shop" ADD COLUMN "ownerAssistantEnabled" BOOLEAN NOT NULL DEFAULT false;

-- Revisiones periódicas: cada cuántos días le toca volver al paciente tras este servicio.
ALTER TABLE "Service" ADD COLUMN "recallDays" INTEGER;
-- Cuándo se avisó al paciente de que le tocaba volver tras esta cita.
ALTER TABLE "Appointment" ADD COLUMN "recallSentAt" TIMESTAMP(3);
CREATE INDEX "Appointment_shopId_status_recallSentAt_idx" ON "Appointment"("shopId", "status", "recallSentAt");
