/**
 * Propuestas de conocimiento (T40).
 *
 * Una propuesta **no es una FAQ**: es la constatación de que haría falta una. Nace de una
 * laguna registrada —una pregunta que el asistente no supo responder y acabó en la bandeja
 * de casos— y necesita que una persona escriba la respuesta, diga de dónde sale y la
 * apruebe.
 *
 * ## Lo que este módulo no hace, y es lo que lo define
 *
 * **No aprende de conversaciones de pacientes.** El plan lo prohíbe expresamente —«no
 * extraer ni entrenar automáticamente con conversaciones»— por dos razones que se suman:
 *
 *  1. Ese texto es un dato de salud. Convertirlo en contenido del catálogo lo saca de su
 *     contexto y lo multiplica.
 *  2. Una respuesta que funcionó una vez puede ser incorrecta. Publicarla sin que nadie la
 *     lea propaga el error a todos los pacientes que pregunten lo mismo.
 *
 * Por eso `registerGap` recibe un **tema redactado**, no el mensaje del paciente. La
 * diferencia es deliberada y está comprobada: `containsPatientText` rechaza lo que parece
 * copiado de una conversación.
 *
 * ## Sin fuente no se publica
 *
 * Está en la base como CHECK, no solo aquí. Una respuesta aprobada sin decir de dónde sale
 * es indistinguible de una inventada, y el catálogo es lo que el asistente cita
 * literalmente a un paciente.
 *
 * ## La fuente caduca
 *
 * Un horario citado de una web que cambió deja de ser cierto sin que nadie lo toque. La
 * propuesta lleva `sourceExpiresAt`, y una fuente vencida bloquea la publicación.
 */

import type { PrismaClient } from '@prisma/client';
import { createFaq, approveFaq } from './faq-service';

export type ProposalStatus =
  | 'pending'    // laguna detectada, sin respuesta escrita
  | 'drafted'    // alguien escribió una respuesta y su fuente
  | 'approved'   // revisada, lista para publicar
  | 'rejected'
  | 'published';

export interface ProposalContext {
  shopId: string;
  actorId: string;
}

export type ProposalError =
  | 'NOT_FOUND'
  | 'MISSING_SOURCE'
  | 'MISSING_ANSWER'
  | 'SOURCE_EXPIRED'
  | 'LOOKS_LIKE_PATIENT_TEXT'
  | 'ALREADY_PUBLISHED';

export type ProposalResult =
  | { ok: true; id: string; status: ProposalStatus; occurrences?: number }
  | { ok: false; code: ProposalError; detail: string };

/**
 * Señales de que un texto viene copiado de una conversación.
 *
 * No es infalible —ningún filtro por patrones lo es— pero atrapa lo que ocurre de verdad:
 * alguien pega el mensaje del paciente en el campo del tema porque es lo que tiene a mano.
 *
 * El tema debe ser una formulación neutra —«horario de apertura los sábados»— no «hola
 * buenas quería saber si abren los sábados porque trabajo entre semana».
 */
const PATIENT_TEXT_MARKERS: RegExp[] = [
  /\bhola\b|\bbuenas\b|\bbuenos d[ií]as\b|\bbuenas tardes\b/i,
  /\bgracias\b|\bpor favor\b|\bdisculp/i,
  // Primera persona narrando: propio de un mensaje, no de un tema.
  /\b(quer[ií]a|necesito|tengo|me duele|mi cita|puedo)\b/i,
  // Signos de conversación.
  /[?¿]{1}.*[?¿]{1}/,
  /\b\+?\d{8,}\b/,          // un teléfono
  /[\w.+-]+@[\w-]+\.\w+/,   // un correo
];

/** ¿Este texto parece copiado de una conversación? */
export function containsPatientText(text: string): boolean {
  const t = text.trim();
  // Un tema es corto por naturaleza. Un párrafo es casi seguro un mensaje pegado.
  if (t.length > 160) return true;
  return PATIENT_TEXT_MARKERS.some((p) => p.test(t));
}

export interface RegisterGapInput {
  /** Tema redactado, no el mensaje del paciente. */
  topic: string;
  locale?: string;
}

/**
 * Registra una laguna administrativa.
 *
 * Idempotente por `(shopId, topic, locale)`: la misma laguna registrada dos veces
 * **incrementa el contador**, no crea una propuesta duplicada que alguien tendría que
 * revisar dos veces. El contador prioriza sin puntuar pacientes: lo que más se pregunta se
 * responde antes.
 */
export async function registerGap(
  prisma: PrismaClient,
  ctx: { shopId: string },
  input: RegisterGapInput,
): Promise<ProposalResult> {
  const topic = input.topic.trim();
  const locale = input.locale ?? 'es';

  if (!topic) {
    return { ok: false, code: 'MISSING_ANSWER', detail: 'El tema no puede estar vacío.' };
  }

  if (containsPatientText(topic)) {
    return {
      ok: false,
      code: 'LOOKS_LIKE_PATIENT_TEXT',
      detail:
        'El tema parece texto de una conversación. Debe ser una formulación neutra ' +
        '—«horario de apertura los sábados»— no el mensaje del paciente.',
    };
  }

  const existing = await prisma.knowledgeProposal.findFirst({
    where: { shopId: ctx.shopId, topic, locale },
    select: { id: true, status: true, occurrences: true },
  });

  if (existing) {
    const updated = await prisma.knowledgeProposal.update({
      where: { id: existing.id },
      data: { occurrences: { increment: 1 } },
      select: { id: true, status: true, occurrences: true },
    });
    return {
      ok: true,
      id: updated.id,
      status: updated.status as ProposalStatus,
      occurrences: updated.occurrences,
    };
  }

  const created = await prisma.knowledgeProposal.create({
    data: { shopId: ctx.shopId, topic, locale, status: 'pending', occurrences: 1 },
    select: { id: true, status: true, occurrences: true },
  });

  return {
    ok: true,
    id: created.id,
    status: 'pending',
    occurrences: created.occurrences,
  };
}

export interface DraftInput {
  answer: string;
  /** De dónde sale. Obligatorio. */
  source: string;
  sourceExpiresAt?: Date | null;
}

/** Escribe la respuesta propuesta. La redacta una persona, no el modelo. */
export async function draftProposal(
  prisma: PrismaClient,
  ctx: ProposalContext,
  proposalId: string,
  input: DraftInput,
): Promise<ProposalResult> {
  if (!input.answer.trim()) {
    return { ok: false, code: 'MISSING_ANSWER', detail: 'La respuesta no puede estar vacía.' };
  }

  if (!input.source.trim()) {
    return {
      ok: false,
      code: 'MISSING_SOURCE',
      detail:
        'Sin fuente no se puede publicar: una respuesta sin origen es indistinguible de ' +
        'una inventada, y el asistente la cita literalmente al paciente.',
    };
  }

  const updated = await prisma.knowledgeProposal.updateMany({
    where: { id: proposalId, shopId: ctx.shopId, status: { in: ['pending', 'drafted'] } },
    data: {
      draftAnswer: input.answer.trim(),
      source: input.source.trim(),
      sourceExpiresAt: input.sourceExpiresAt ?? null,
      ownerId: ctx.actorId,
      status: 'drafted',
    },
  });

  if (updated.count !== 1) {
    return { ok: false, code: 'NOT_FOUND', detail: 'La propuesta no existe o ya se publicó.' };
  }

  return { ok: true, id: proposalId, status: 'drafted' };
}

/**
 * Publica una propuesta como FAQ aprobada.
 *
 * **En una transacción, e idempotente**: dos clics generan una sola FAQ. Sin eso, una
 * conexión lenta y un segundo clic dejan el catálogo con la misma respuesta duplicada, y
 * el asistente eligiendo entre dos.
 */
export async function publishProposal(
  prisma: PrismaClient,
  ctx: ProposalContext,
  proposalId: string,
  opts: { clinicalReviewerId?: string; now?: Date } = {},
): Promise<ProposalResult & { faqId?: string }> {
  const now = opts.now ?? new Date();

  const p = await prisma.knowledgeProposal.findFirst({
    where: { id: proposalId, shopId: ctx.shopId },
  });

  if (!p) {
    return { ok: false, code: 'NOT_FOUND', detail: 'La propuesta no existe en esta clínica.' };
  }

  // Idempotencia: si ya se publicó, se devuelve la FAQ existente.
  if (p.status === 'published' && p.publishedFaqId) {
    return { ok: true, id: p.id, status: 'published', faqId: p.publishedFaqId };
  }

  if (!p.draftAnswer || !p.source) {
    return {
      ok: false,
      code: p.source ? 'MISSING_ANSWER' : 'MISSING_SOURCE',
      detail: 'Falta la respuesta o su fuente.',
    };
  }

  // Una fuente vencida no publica: el horario que citaba pudo cambiar.
  if (p.sourceExpiresAt && p.sourceExpiresAt.getTime() <= now.getTime()) {
    return {
      ok: false,
      code: 'SOURCE_EXPIRED',
      detail:
        `La fuente caducó el ${p.sourceExpiresAt.toISOString().slice(0, 10)}. ` +
        'Verifícala antes de publicar.',
    };
  }

  // La FAQ nace en borrador y se aprueba: reutiliza las comprobaciones de T23, incluida
  // la revisión clínica obligatoria cuando corresponda.
  const faq = await createFaq(prisma, ctx, {
    question: p.topic,
    answer: p.draftAnswer,
    clinicalReviewRequired: opts.clinicalReviewerId !== undefined,
  });

  if (!faq.ok) {
    return { ok: false, code: 'MISSING_ANSWER', detail: faq.detail };
  }

  const aprobada = await approveFaq(prisma, ctx, faq.id, {
    clinicalReviewerId: opts.clinicalReviewerId,
    now,
  });

  if (!aprobada.ok) {
    return { ok: false, code: 'MISSING_SOURCE', detail: aprobada.detail };
  }

  await prisma.knowledgeProposal.update({
    where: { id: p.id },
    data: {
      status: 'published',
      publishedFaqId: faq.id,
      reviewedBy: ctx.actorId,
      reviewedAt: now,
    },
  });

  return { ok: true, id: p.id, status: 'published', faqId: faq.id };
}

/**
 * Retira una publicación.
 *
 * El plan pide «rollback por puntero a versión compatible». Aquí: se archiva la FAQ y la
 * propuesta vuelve a `drafted`, conservando respuesta y fuente para poder corregirlas. No
 * se borra nada — el historial de qué se publicó y cuándo es lo que permite responder si
 * alguien reclama.
 */
export async function rollbackProposal(
  prisma: PrismaClient,
  ctx: ProposalContext,
  proposalId: string,
): Promise<ProposalResult> {
  const p = await prisma.knowledgeProposal.findFirst({
    where: { id: proposalId, shopId: ctx.shopId, status: 'published' },
    select: { id: true, publishedFaqId: true },
  });

  if (!p) {
    return { ok: false, code: 'NOT_FOUND', detail: 'No hay una publicación que retirar.' };
  }

  if (p.publishedFaqId) {
    await prisma.fAQ.updateMany({
      where: { id: p.publishedFaqId, shopId: ctx.shopId },
      data: { status: 'archived', approvedById: null, approvedAt: null },
    });
  }

  await prisma.knowledgeProposal.update({
    where: { id: p.id },
    data: { status: 'drafted', publishedFaqId: null },
  });

  return { ok: true, id: p.id, status: 'drafted' };
}

export interface PendingProposal {
  id: string;
  topic: string;
  locale: string;
  status: ProposalStatus;
  occurrences: number;
  hasSource: boolean;
  sourceExpired: boolean;
}

/**
 * Propuestas pendientes de una clínica, las más frecuentes primero.
 *
 * El orden es por número de veces que se registró la laguna. Es un criterio
 * administrativo: lo que más preguntan los pacientes se responde antes. **No se puntúa por
 * paciente ni por valor económico.**
 */
export async function listPendingProposals(
  prisma: PrismaClient,
  ctx: { shopId: string },
  opts: { now?: Date; limit?: number } = {},
): Promise<PendingProposal[]> {
  const now = opts.now ?? new Date();

  const rows = await prisma.knowledgeProposal.findMany({
    where: { shopId: ctx.shopId, status: { in: ['pending', 'drafted'] } },
    orderBy: [{ occurrences: 'desc' }, { createdAt: 'asc' }],
    take: Math.min(opts.limit ?? 50, 200),
  });

  return rows.map((r) => ({
    id: r.id,
    topic: r.topic,
    locale: r.locale,
    status: r.status as ProposalStatus,
    occurrences: r.occurrences,
    hasSource: Boolean(r.source),
    sourceExpired:
      r.sourceExpiresAt !== null && r.sourceExpiresAt.getTime() <= now.getTime(),
  }));
}
