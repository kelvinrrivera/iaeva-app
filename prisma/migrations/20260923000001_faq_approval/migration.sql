-- T23: ciclo de aprobación y versionado de FAQ.
--
-- Una FAQ llega literalmente a un paciente que pregunta. Sin estado, cualquiera que
-- pudiera editar el catálogo cambiaba lo que el agente responde, sin revisión ni rastro.

ALTER TABLE "FAQ" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'draft';
ALTER TABLE "FAQ" ADD COLUMN "authorId" TEXT;
ALTER TABLE "FAQ" ADD COLUMN "approvedById" TEXT;
ALTER TABLE "FAQ" ADD COLUMN "approvedAt" TIMESTAMP(3);
ALTER TABLE "FAQ" ADD COLUMN "clinicalReviewRequired" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "FAQ" ADD COLUMN "expiresAt" TIMESTAMP(3);
ALTER TABLE "FAQ" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

CREATE INDEX "FAQ_shopId_status_idx" ON "FAQ"("shopId", "status");

-- Una FAQ aprobada tiene constancia de quién la aprobó. Sin esto, `approved` podría
-- ponerse desde cualquier sitio sin dejar responsable.
ALTER TABLE "FAQ" ADD CONSTRAINT "FAQ_approved_has_approver"
    CHECK (("status" <> 'approved') OR ("approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL));

-- Las FAQ que ya existían se dan por aprobadas: estaban sirviéndose en producción, y
-- marcarlas `draft` las retiraría de golpe del catálogo sin que nadie lo pidiera.
-- Se marcan con un aprobador explícito que dice de dónde vienen, para que la migración
-- sea distinguible de una aprobación real.
UPDATE "FAQ"
   SET "status" = 'approved',
       "approvedById" = 'migration:20260923000001',
       "approvedAt" = NOW()
 WHERE "status" = 'draft';

CREATE TABLE "FAQRevision" (
    "id" TEXT NOT NULL,
    "faqId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "authorId" TEXT,
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FAQRevision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FAQRevision_faqId_revision_key" ON "FAQRevision"("faqId", "revision");
CREATE INDEX "FAQRevision_shopId_faqId_idx" ON "FAQRevision"("shopId", "faqId");
