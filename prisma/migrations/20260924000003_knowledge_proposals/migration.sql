-- T40: propuestas de conocimiento con fuente, propietario y caducidad.

CREATE TABLE "KnowledgeProposal" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "draftAnswer" TEXT,
    "source" TEXT,
    "ownerId" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'es',
    "sourceExpiresAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'pending',
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "publishedFaqId" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeProposal_pkey" PRIMARY KEY ("id")
);

-- Una propuesta por tema e idioma: registrar la misma laguna dos veces incrementa el
-- contador, no crea una propuesta duplicada que alguien tendría que revisar dos veces.
CREATE UNIQUE INDEX "KnowledgeProposal_shopId_topic_locale_key"
    ON "KnowledgeProposal"("shopId", "topic", "locale");
CREATE INDEX "KnowledgeProposal_shopId_status_occurrences_idx"
    ON "KnowledgeProposal"("shopId", "status", "occurrences");

ALTER TABLE "KnowledgeProposal" ADD CONSTRAINT "KnowledgeProposal_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- **Sin fuente no es publicable.** El plan lo exige, y la base lo impone: una propuesta
-- aprobada sin decir de dónde sale la respuesta es indistinguible de una inventada.
ALTER TABLE "KnowledgeProposal" ADD CONSTRAINT "KnowledgeProposal_approved_has_source"
    CHECK (
      "status" NOT IN ('approved', 'published')
      OR ("source" IS NOT NULL AND length(trim("source")) > 0
          AND "draftAnswer" IS NOT NULL AND "ownerId" IS NOT NULL)
    );
