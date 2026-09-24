-- T45 — Contrato de conversación para la bandeja de recepción.

CREATE TABLE "InboxMessage" (
    "id"                TEXT NOT NULL,
    "shopId"            TEXT NOT NULL,
    "conversationId"    TEXT NOT NULL,
    "actorKind"         TEXT NOT NULL,
    "actorId"           TEXT,
    "direction"         TEXT NOT NULL,
    "providerMessageId" TEXT,
    "clientMessageId"   TEXT,
    "body"              TEXT,
    "mediaRef"          TEXT,
    "mediaType"         TEXT,
    "deliveryStatus"    TEXT DEFAULT 'sent',
    "failureReason"     TEXT,
    "sentAt"            TIMESTAMP(3),
    "deliveredAt"       TIMESTAMP(3),
    "readAt"            TIMESTAMP(3),
    "createdAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"         TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InboxMessage_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "InboxMessage"
    ADD CONSTRAINT "InboxMessage_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "InboxMessage_cursor_idx"
    ON "InboxMessage"("shopId", "conversationId", "createdAt", "id");
CREATE INDEX "InboxMessage_direction_idx"
    ON "InboxMessage"("shopId", "conversationId", "direction");

-- Identidad de proveedor única POR CLÍNICA.
--
-- Por clínica y no global: dos clínicas con cuentas de Meta distintas pueden recibir el
-- mismo id sin que eso signifique que es el mismo mensaje. Un único global haría que el
-- mensaje de una tumbara el de la otra.
CREATE UNIQUE INDEX "InboxMessage_provider_unique"
    ON "InboxMessage"("shopId", "providerMessageId")
    WHERE "providerMessageId" IS NOT NULL;

-- Idempotencia de envío: un doble clic no crea dos mensajes.
CREATE UNIQUE INDEX "InboxMessage_client_unique"
    ON "InboxMessage"("shopId", "clientMessageId")
    WHERE "clientMessageId" IS NOT NULL;

-- Un mensaje del equipo dice QUIÉN lo escribió.
--
-- Sin esto, una bandeja donde dos recepcionistas responden no puede decir quién dijo qué,
-- que es justo lo que hace falta cuando un paciente reclama.
ALTER TABLE "InboxMessage"
    ADD CONSTRAINT "InboxMessage_staff_has_actor"
    CHECK ("actorKind" <> 'staff' OR "actorId" IS NOT NULL);

ALTER TABLE "InboxMessage"
    ADD CONSTRAINT "InboxMessage_actorKind_valid"
    CHECK ("actorKind" IN ('patient', 'ai', 'staff', 'system'));

ALTER TABLE "InboxMessage"
    ADD CONSTRAINT "InboxMessage_direction_valid"
    CHECK ("direction" IN ('inbound', 'outbound'));

-- No se afirma entrega ni lectura sin evidencia del proveedor.
--
-- El plan lo exige. La restricción impide marcar `read` sin la marca temporal que lo
-- respalda: sin esto, un bug en el manejo de recibos produciría «leído» inventados, y un
-- «leído» falso es una afirmación sobre lo que otra persona hizo.
ALTER TABLE "InboxMessage"
    ADD CONSTRAINT "InboxMessage_receipts_have_evidence"
    CHECK (
      ("deliveryStatus" <> 'delivered' OR "deliveredAt" IS NOT NULL)
      AND ("deliveryStatus" <> 'read' OR "readAt" IS NOT NULL)
    );

ALTER TABLE "InboxMessage"
    ADD CONSTRAINT "InboxMessage_status_valid"
    CHECK ("deliveryStatus" IS NULL
           OR "deliveryStatus" IN ('sent', 'delivered', 'read', 'failed', 'unknown'));

-- ── Notas privadas ──────────────────────────────────────────────────────────

CREATE TABLE "ConversationNote" (
    "id"             TEXT NOT NULL,
    "shopId"         TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "authorId"       TEXT NOT NULL,
    "body"           TEXT NOT NULL,
    "mentions"       TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"      TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConversationNote_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "ConversationNote"
    ADD CONSTRAINT "ConversationNote_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "ConversationNote_conversation_idx"
    ON "ConversationNote"("shopId", "conversationId", "createdAt");

-- Una nota vacía no aporta y ensucia el hilo.
ALTER TABLE "ConversationNote"
    ADD CONSTRAINT "ConversationNote_body_not_empty"
    CHECK (length(trim("body")) > 0);

-- ── Cursor de lectura ───────────────────────────────────────────────────────

CREATE TABLE "InboxReadCursor" (
    "id"                TEXT NOT NULL,
    "shopId"            TEXT NOT NULL,
    "conversationId"    TEXT NOT NULL,
    "userId"            TEXT NOT NULL,
    "lastReadMessageId" TEXT,
    "lastReadAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboxReadCursor_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InboxReadCursor_unique"
    ON "InboxReadCursor"("shopId", "conversationId", "userId");
CREATE INDEX "InboxReadCursor_user_idx"
    ON "InboxReadCursor"("shopId", "userId");
