-- T41 — Preferencia lingüística individual.
--
-- Nullable a propósito: `null` significa «usa el default de la clínica», que es distinto
-- de haber elegido el idioma de la clínica explícitamente. Un valor por defecto no nulo
-- haría indistinguible una preferencia declarada de una ausencia de preferencia.

ALTER TABLE "Client" ADD COLUMN "preferredLocale" TEXT;
ALTER TABLE "Client" ADD COLUMN "preferredAddress" TEXT;

-- El tratamiento es un conjunto cerrado. Un valor libre acabaría en el prompt del modelo,
-- que es superficie de inyección.
ALTER TABLE "Client"
    ADD CONSTRAINT "Client_preferredAddress_valid"
    CHECK ("preferredAddress" IS NULL OR "preferredAddress" IN ('tu', 'usted', 'vos'));
