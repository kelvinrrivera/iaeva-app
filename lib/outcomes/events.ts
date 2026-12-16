/**
 * Eventos de resultado (T42).
 *
 * De aquí salen los números que se le enseñan a una clínica para decirle si esto le sirve.
 * Por eso las reglas van en el registro, no en el informe: un número mal contado se
 * descubre cuando alguien lo compara con su caja, y para entonces ya se tomó una decisión
 * con él.
 *
 * ## Las tres prohibiciones del plan
 *
 * **Una reserva no es una asistencia.** Son dos eventos distintos (`booking` y
 * `attendance`) porque son dos hechos distintos, y la diferencia entre ambos es
 * precisamente la métrica que importa. Contar reservas como asistencias haría que un mes
 * con muchas ausencias pareciera excelente.
 *
 * **Un presupuesto no es un ingreso.** `payment` se registra con lo **cobrado**, nunca con
 * lo presupuestado. Un presupuesto es una intención; tratarlo como ingreso infla el retorno
 * con dinero que quizá nunca llegue.
 *
 * **Un mensaje repetido no es una solicitud nueva.** La unicidad es
 * `(shopId, kind, sourceType, sourceId)`: un paciente que escribe tres veces produce un
 * evento, no tres. Sin eso el denominador se infla y todas las tasas salen mejores de lo
 * que son.
 *
 * ## Las correcciones no borran
 *
 * Un reembolso, una cita anulada o un cobro mal imputado **anulan** el evento dejando
 * motivo y autor. Borrar la fila haría cuadrar el informe y perdería que hubo un error,
 * que es justo lo que hay que poder auditar.
 *
 * ## Coste desconocido no es coste cero
 *
 * `costMinor: null` significa que no se sabe. El informe lo marca como incompleto en vez
 * de sumar cero, porque un cero silencioso hace que el coste por atención parezca menor de
 * lo que es — y esa cifra es la que decide si se renueva el contrato.
 */

import type { PrismaClient } from '@prisma/client';

/**
 * Los cinco hechos del recorrido.
 *
 * `intervention` es lo que hizo el sistema (un seguimiento, una oferta de hueco); separarlo
 * de `request` permite distinguir lo que el paciente pidió de lo que nosotros provocamos.
 */
export type OutcomeKind =
  | 'request'       // alguien pidió algo
  | 'intervention'  // el sistema actuó
  | 'booking'       // se reservó una cita
  | 'attendance'    // la persona acudió
  | 'payment';      // se cobró

export type OutcomeSourceType =
  | 'appointment'
  | 'case'
  | 'slot_offer'
  | 'followup'
  | 'conversation'
  | 'recall';      // aviso de revisión periódica

export interface RecordOutcomeInput {
  kind: OutcomeKind;
  sourceType: OutcomeSourceType;
  sourceId: string;
  /** Cuándo ocurrió el hecho, no cuándo se registra. */
  occurredAt: Date;
  /** Solo en `payment`, y solo cobrado. En unidades menores. */
  amountMinor?: number | null;
  currency?: string | null;
  /** `null` es desconocido, no cero. */
  costMinor?: number | null;
}

export type OutcomeError =
  | 'AMOUNT_ON_NON_PAYMENT'
  | 'PAYMENT_WITHOUT_AMOUNT'
  | 'AMOUNT_WITHOUT_CURRENCY'
  | 'NEGATIVE_AMOUNT'
  | 'NOT_FOUND';

export type OutcomeResult =
  | { ok: true; id: string; created: boolean }
  | { ok: false; code: OutcomeError; detail: string };

/**
 * Registra un hecho.
 *
 * **Idempotente.** Volver a registrar el mismo hecho devuelve el que ya estaba, sin
 * duplicar ni sobrescribir. Eso permite reprocesar un periodo sin miedo: si un worker se
 * repite —y se repiten, es un sistema de entrega al menos una vez— las métricas no se
 * mueven.
 */
export async function recordOutcome(
  prisma: PrismaClient,
  ctx: { shopId: string },
  input: RecordOutcomeInput,
): Promise<OutcomeResult> {
  // Un importe fuera de un cobro sería un ingreso inventado en otro sitio del informe.
  if (input.kind !== 'payment' && input.amountMinor != null) {
    return {
      ok: false,
      code: 'AMOUNT_ON_NON_PAYMENT',
      detail: 'Solo un cobro lleva importe. Una reserva no es dinero.',
    };
  }

  if (input.kind === 'payment') {
    if (input.amountMinor == null) {
      return {
        ok: false,
        code: 'PAYMENT_WITHOUT_AMOUNT',
        detail: 'Un cobro sin importe no se puede sumar.',
      };
    }
    if (input.amountMinor < 0) {
      return {
        ok: false,
        code: 'NEGATIVE_AMOUNT',
        detail:
          'Un reembolso corrige el cobro original; no se registra como importe negativo.',
      };
    }
    if (!input.currency) {
      return {
        ok: false,
        code: 'AMOUNT_WITHOUT_CURRENCY',
        detail: 'Sumar importes sin moneda mezcla países y da un número inventado.',
      };
    }
  }

  const clave = {
    shopId_kind_sourceType_sourceId: {
      shopId: ctx.shopId,
      kind: input.kind,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
    },
  };

  const ya = await prisma.outcomeEvent.findUnique({
    where: clave,
    select: { id: true },
  });

  if (ya) return { ok: true, id: ya.id, created: false };

  try {
    const e = await prisma.outcomeEvent.create({
      data: {
        shopId: ctx.shopId,
        kind: input.kind,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        occurredAt: input.occurredAt,
        amountMinor: input.amountMinor ?? null,
        currency: input.currency ?? null,
        costMinor: input.costMinor ?? null,
      },
      select: { id: true },
    });
    return { ok: true, id: e.id, created: true };
  } catch {
    // Carrera: otro proceso lo insertó entre la lectura y ahora. El índice único hizo su
    // trabajo; se devuelve el que ganó.
    const existente = await prisma.outcomeEvent.findUnique({
      where: clave,
      select: { id: true },
    });
    if (existente) return { ok: true, id: existente.id, created: false };
    throw new Error('No se pudo registrar el evento de resultado.');
  }
}

/**
 * Anula un evento.
 *
 * El caso típico es un reembolso: el cobro existió, y sigue constando, pero deja de contar
 * como ingreso. Borrarlo haría cuadrar el informe y perdería que hubo una devolución.
 *
 * Idempotente: anular dos veces no cambia el motivo original ni quién lo anuló primero.
 */
export async function correctOutcome(
  prisma: PrismaClient,
  ctx: { shopId: string; actorId: string },
  eventId: string,
  reason: string,
  now: Date = new Date(),
): Promise<OutcomeResult> {
  if (!reason.trim()) {
    throw new Error('Una corrección sin motivo pierde el dato en silencio.');
  }

  const e = await prisma.outcomeEvent.findFirst({
    where: { id: eventId, shopId: ctx.shopId },
    select: { id: true, correctedAt: true },
  });

  if (!e) {
    return { ok: false, code: 'NOT_FOUND', detail: 'El evento no existe en esta clínica.' };
  }

  if (e.correctedAt) return { ok: true, id: e.id, created: false };

  await prisma.outcomeEvent.update({
    where: { id: e.id },
    data: { correctedAt: now, correctionReason: reason.trim(), correctedBy: ctx.actorId },
  });

  return { ok: true, id: e.id, created: false };
}

/**
 * Imputa un coste a un evento ya registrado.
 *
 * Separado del registro porque el coste se conoce después: los mensajes oficiales se
 * facturan por conversación y el importe llega con retraso. Registrar el hecho esperando a
 * saber su coste dejaría el recuento incompleto durante días.
 */
export async function attachCost(
  prisma: PrismaClient,
  ctx: { shopId: string },
  eventId: string,
  costMinor: number,
): Promise<OutcomeResult> {
  if (costMinor < 0) {
    return { ok: false, code: 'NEGATIVE_AMOUNT', detail: 'Un coste no puede ser negativo.' };
  }

  const r = await prisma.outcomeEvent.updateMany({
    where: { id: eventId, shopId: ctx.shopId },
    data: { costMinor },
  });

  if (r.count === 0) {
    return { ok: false, code: 'NOT_FOUND', detail: 'El evento no existe en esta clínica.' };
  }

  return { ok: true, id: eventId, created: false };
}
