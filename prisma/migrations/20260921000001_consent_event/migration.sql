-- T08: registro de consentimiento y bajas.
--
-- Antes de esta migración no existía NINGÚN modelo de consentimiento: no había forma de
-- que un paciente se diera de baja de mensajes de marketing, ni de registrar con qué base
-- y con qué versión de aviso se le contacta.
--
-- Append-only a propósito: hay que poder demostrar qué se concedió, cuándo, con qué aviso
-- y cuándo se retiró. Sobrescribir una fila destruiría esa prueba. La decisión vigente es
-- el evento más reciente de (shopId, clientId, purpose, channel).

CREATE TABLE "ConsentEvent" (
    "id"            TEXT NOT NULL,
    "shopId"        TEXT NOT NULL,
    "clientId"      TEXT NOT NULL,
    "purpose"       TEXT NOT NULL,
    "channel"       TEXT NOT NULL,
    "granted"       BOOLEAN NOT NULL,
    "noticeVersion" TEXT,
    "source"        TEXT NOT NULL,
    "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsentEvent_pkey" PRIMARY KEY ("id")
);

-- La consulta caliente es "última decisión para este paciente, finalidad y canal".
CREATE INDEX "ConsentEvent_shopId_clientId_purpose_channel_createdAt_idx"
  ON "ConsentEvent"("shopId", "clientId", "purpose", "channel", "createdAt");

ALTER TABLE "ConsentEvent" ADD CONSTRAINT "ConsentEvent_shopId_fkey"
  FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ConsentEvent" ADD CONSTRAINT "ConsentEvent_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
