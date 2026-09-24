-- SEC-02: permitir revocar el acceso de una persona sin destruir el historial.
--
-- Hasta ahora `Membership` no tenía ningún campo de estado. Retirar el acceso de alguien
-- (una baja, un despido, un contrato terminado) exigía BORRAR la fila, y con ella la
-- trazabilidad de quién tuvo acceso a qué clínica y con qué rol.
--
-- La matriz de 05-VALIDACION exige en SEC-02 que una «membresía revocada durante sesión»
-- pierda el acceso «en la siguiente operación sensible». Sin estado explícito eso no era
-- implementable sin perder auditoría.
--
-- Por defecto ACTIVE: las membresías existentes conservan su acceso actual. Es una
-- migración expand pura, sin pérdida de datos.

CREATE TYPE "MembershipStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REVOKED');

ALTER TABLE "Membership"
  ADD COLUMN "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "revokedAt" TIMESTAMP(3);

-- La resolución de tenant filtra por (userId, status): sin índice, cada petición
-- autenticada haría un escaneo secuencial.
CREATE INDEX "Membership_userId_status_idx" ON "Membership"("userId", "status");
