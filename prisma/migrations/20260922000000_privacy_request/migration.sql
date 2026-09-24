-- T19 / PRIV-02: solicitudes de derechos de datos.
--
-- Antes no existía ninguna tabla. La ruta de borrado de Meta validaba la firma,
-- REGISTRABA EL ID EN CONSOLA y devolvía un código de confirmación aleatorio que no se
-- guardaba en ninguna parte. El endpoint de estado respondía `processed` a CUALQUIER
-- código, incluido uno inventado.
--
-- Es decir: ante una solicitud de supresión se afirmaba —a Meta y por extensión a la
-- persona— que sus datos se habían borrado, sin borrar nada y sin forma de comprobarlo.
-- La matriz lo prohíbe expresamente (PRIV-02): «Pendiente real; jamás `processed`
-- ficticio».
--
-- La clave única (provider, externalUserId) hace la solicitud idempotente: Meta puede
-- reenviar la notificación y no debe generar dos códigos válidos para la misma persona.

CREATE TABLE "PrivacyRequest" (
    "id"               TEXT NOT NULL,
    "provider"         TEXT NOT NULL,
    "externalUserId"   TEXT NOT NULL,
    "confirmationCode" TEXT NOT NULL,
    "status"           TEXT NOT NULL DEFAULT 'received',
    "deletedRecords"   INTEGER,
    "notes"            TEXT,
    "completedAt"      TIMESTAMP(3),
    "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"        TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrivacyRequest_pkey" PRIMARY KEY ("id")
);

-- El código público es la clave de consulta del endpoint de estado.
CREATE UNIQUE INDEX "PrivacyRequest_confirmationCode_key"
  ON "PrivacyRequest"("confirmationCode");

-- Idempotencia ante reenvíos del proveedor.
CREATE UNIQUE INDEX "PrivacyRequest_provider_externalUserId_key"
  ON "PrivacyRequest"("provider", "externalUserId");

-- Consulta operativa: qué solicitudes siguen pendientes de revisión.
CREATE INDEX "PrivacyRequest_status_createdAt_idx"
  ON "PrivacyRequest"("status", "createdAt");
