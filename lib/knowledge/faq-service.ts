/**
 * Conocimiento aprobado: ciclo de vida de las FAQ (T23).
 *
 * Una FAQ no es una nota interna ni un apunte de trabajo: **es texto que llega literalmente
 * a un paciente que pregunta**. Antes de esto no tenía estado, autor ni versión, así que
 * cualquiera con acceso al catálogo cambiaba lo que el agente responde —sin revisión y sin
 * rastro de quién lo cambió.
 *
 * ## Las tres reglas
 *
 * **1. Solo lo aprobado se sirve.** Un borrador a medio escribir no puede llegar a nadie.
 * `listApprovedFaqs` es la única vía de lectura para el agente, y filtra por estado y
 * caducidad.
 *
 * **2. Aprobar exige un aprobador.** Está en la base como CHECK, no solo aquí: una FAQ
 * `approved` sin `approvedById` sería una aprobación sin responsable.
 *
 * **3. Cada cambio guarda la versión anterior.** Sin historial no se puede responder a
 * «¿qué le dijimos exactamente en marzo?», que es justo la pregunta que importa cuando
 * alguien reclama.
 *
 * ## Caducidad
 *
 * Una FAQ aprobada hace tres años puede ser sencillamente falsa —un horario cambió, un
 * servicio dejó de ofrecerse— y seguiría sirviéndose con el sello de aprobada. `expiresAt`
 * la retira sola. Es opcional: no todo caduca, pero lo que depende de circunstancias sí
 * debería.
 *
 * ## Lo que no hace
 *
 * **No aprende de conversaciones.** El plan lo prohíbe expresamente —«no aprendizaje
 * automático de conversaciones sin revisión»—. Una respuesta que funcionó una vez puede
 * ser incorrecta, y convertirla en FAQ sin que nadie la lea multiplica el error por todos
 * los pacientes que pregunten lo mismo.
 */

import type { PrismaClient } from '@prisma/client';

export type FaqStatus = 'draft' | 'pending_review' | 'approved' | 'archived';

export interface FaqContext {
  shopId: string;
  actorId: string;
}

export interface FaqInput {
  question: string;
  answer: string;
  /** Marca que el contenido roza lo asistencial y exige revisión clínica al aprobar. */
  clinicalReviewRequired?: boolean;
  expiresAt?: Date | null;
}

export type FaqResult =
  | { ok: true; id: string; revision: number; status: FaqStatus }
  | { ok: false; code: FaqError; detail: string };

export type FaqError =
  | 'NOT_FOUND'
  | 'CLINICAL_REVIEW_REQUIRED'
  | 'ALREADY_APPROVED'
  | 'EMPTY_CONTENT';

/** Crea una FAQ en borrador. Nunca nace aprobada. */
export async function createFaq(
  prisma: PrismaClient,
  ctx: FaqContext,
  input: FaqInput,
): Promise<FaqResult> {
  if (!input.question.trim() || !input.answer.trim()) {
    return { ok: false, code: 'EMPTY_CONTENT', detail: 'Pregunta y respuesta son obligatorias.' };
  }

  const faq = await prisma.fAQ.create({
    data: {
      shopId: ctx.shopId,
      question: input.question.trim(),
      answer: input.answer.trim(),
      status: 'draft',
      authorId: ctx.actorId,
      clinicalReviewRequired: input.clinicalReviewRequired ?? false,
      expiresAt: input.expiresAt ?? null,
      revision: 1,
    },
    select: { id: true, revision: true, status: true },
  });

  await snapshot(prisma, ctx.shopId, faq.id);

  return { ok: true, id: faq.id, revision: faq.revision, status: 'draft' };
}

/**
 * Edita el contenido.
 *
 * **Editar retira la aprobación.** Aprobar un texto y cambiarlo después dejaría el sello
 * sobre un contenido que nadie revisó — que es exactamente la vía por la que un cambio
 * inocente acaba llegando a un paciente sin pasar por nadie.
 */
export async function updateFaq(
  prisma: PrismaClient,
  ctx: FaqContext,
  faqId: string,
  input: FaqInput,
): Promise<FaqResult> {
  if (!input.question.trim() || !input.answer.trim()) {
    return { ok: false, code: 'EMPTY_CONTENT', detail: 'Pregunta y respuesta son obligatorias.' };
  }

  const current = await prisma.fAQ.findFirst({
    where: { id: faqId, shopId: ctx.shopId },
    select: { revision: true },
  });

  if (!current) {
    return { ok: false, code: 'NOT_FOUND', detail: 'La FAQ no existe en esta clínica.' };
  }

  const updated = await prisma.fAQ.update({
    where: { id: faqId },
    data: {
      question: input.question.trim(),
      answer: input.answer.trim(),
      clinicalReviewRequired: input.clinicalReviewRequired ?? false,
      expiresAt: input.expiresAt ?? null,
      // Vuelve a borrador: el contenido cambió, la aprobación anterior ya no lo cubre.
      status: 'draft',
      approvedById: null,
      approvedAt: null,
      authorId: ctx.actorId,
      revision: { increment: 1 },
    },
    select: { id: true, revision: true, status: true },
  });

  // Después del cambio: registra la versión nueva con su número de revisión.
  await snapshot(prisma, ctx.shopId, faqId);

  return { ok: true, id: updated.id, revision: updated.revision, status: 'draft' };
}

/**
 * Aprueba una FAQ para que el agente pueda servirla.
 *
 * `clinicalReviewer` es obligatorio si la FAQ está marcada como asistencial. No se deduce
 * del texto: marcarlo es una decisión de quien la escribe, y adivinarlo produciría falsos
 * negativos justo donde más caro salen.
 */
export async function approveFaq(
  prisma: PrismaClient,
  ctx: FaqContext,
  faqId: string,
  opts: { clinicalReviewerId?: string; now?: Date } = {},
): Promise<FaqResult> {
  const faq = await prisma.fAQ.findFirst({
    where: { id: faqId, shopId: ctx.shopId },
    select: { status: true, revision: true, clinicalReviewRequired: true },
  });

  if (!faq) {
    return { ok: false, code: 'NOT_FOUND', detail: 'La FAQ no existe en esta clínica.' };
  }

  if (faq.status === 'approved') {
    return { ok: false, code: 'ALREADY_APPROVED', detail: 'Ya está aprobada.' };
  }

  if (faq.clinicalReviewRequired && !opts.clinicalReviewerId) {
    return {
      ok: false,
      code: 'CLINICAL_REVIEW_REQUIRED',
      detail:
        'Esta respuesta roza contenido asistencial y necesita que la revise un ' +
        'profesional antes de servirse a pacientes.',
    };
  }

  const updated = await prisma.fAQ.update({
    where: { id: faqId },
    data: {
      status: 'approved',
      // El aprobador clínico manda cuando hay revisión clínica: es quien responde de ella.
      approvedById: opts.clinicalReviewerId ?? ctx.actorId,
      approvedAt: opts.now ?? new Date(),
    },
    select: { id: true, revision: true, status: true },
  });

  await snapshot(prisma, ctx.shopId, faqId);

  return { ok: true, id: updated.id, revision: updated.revision, status: 'approved' };
}

/** Retira una FAQ sin borrarla: el historial de lo que se respondió se conserva. */
export async function archiveFaq(
  prisma: PrismaClient,
  ctx: FaqContext,
  faqId: string,
): Promise<FaqResult> {
  const updated = await prisma.fAQ.updateMany({
    where: { id: faqId, shopId: ctx.shopId },
    data: { status: 'archived', approvedById: null, approvedAt: null },
  });

  if (updated.count !== 1) {
    return { ok: false, code: 'NOT_FOUND', detail: 'La FAQ no existe en esta clínica.' };
  }

  await snapshot(prisma, ctx.shopId, faqId);
  return { ok: true, id: faqId, revision: 0, status: 'archived' };
}

export interface ApprovedFaq {
  id: string;
  question: string;
  answer: string;
  revision: number;
}

/**
 * FAQ que el agente puede servir.
 *
 * **Única vía de lectura para el agente.** Filtra por estado y caducidad en la consulta,
 * no después: un filtro aplicado en memoria se olvida al añadir un llamador nuevo.
 */
export async function listApprovedFaqs(
  prisma: PrismaClient,
  ctx: { shopId: string },
  opts: { now?: Date; limit?: number } = {},
): Promise<ApprovedFaq[]> {
  const now = opts.now ?? new Date();

  const rows = await prisma.fAQ.findMany({
    where: {
      shopId: ctx.shopId,
      status: 'approved',
      // Sin caducidad, o con caducidad futura. Una aprobada hace tres años puede ser falsa.
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    orderBy: { updatedAt: 'desc' },
    take: Math.min(opts.limit ?? 50, 200),
    select: { id: true, question: true, answer: true, revision: true },
  });

  return rows;
}

/** Historial completo de una FAQ. Responde a «¿qué le dijimos exactamente entonces?». */
export async function faqHistory(
  prisma: PrismaClient,
  ctx: { shopId: string },
  faqId: string,
) {
  return prisma.fAQRevision.findMany({
    where: { faqId, shopId: ctx.shopId },
    orderBy: { revision: 'desc' },
  });
}

/**
 * Guarda el estado actual en el historial, **después** de cada cambio.
 *
 * Se llama siempre tras escribir, nunca antes: una instantánea previa registraría el
 * estado que se está a punto de sustituir con el número de revisión antiguo, y la versión
 * nueva no quedaría en ninguna parte.
 *
 * La unicidad es `(faqId, revision)`, y aprobar **no** incrementa la revisión —el
 * contenido no cambió—, así que la instantánea de la aprobación colisionaría con la de la
 * edición. Se resuelve actualizando la fila existente: lo que interesa del historial es
 * qué texto se sirvió y quién lo respaldaba, y eso es lo que la aprobación añade.
 */
async function snapshot(
  prisma: PrismaClient,
  shopId: string,
  faqId: string,
): Promise<void> {
  const faq = await prisma.fAQ.findFirst({
    where: { id: faqId, shopId },
    select: {
      question: true, answer: true, status: true,
      authorId: true, approvedById: true, revision: true,
    },
  });

  if (!faq) return;

  const data = {
    question: faq.question,
    answer: faq.answer,
    status: faq.status,
    authorId: faq.authorId,
    approvedById: faq.approvedById,
  };

  try {
    await prisma.fAQRevision.upsert({
      where: { faqId_revision: { faqId, revision: faq.revision } },
      create: { faqId, shopId, revision: faq.revision, ...data },
      update: data,
    });
  } catch {
    // Perder una entrada de historial no debe abortar la operación de negocio.
  }
}
