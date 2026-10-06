/**
 * Reserva atómica de cuota (T14, BILL-04).
 *
 * ## El fallo que corrige
 *
 * `canSendWhatsAppMessage` lee el contador y `trackWhatsAppMessage` lo incrementa después.
 * Entre ambas hay una ventana, y en esa ventana caben todas las peticiones que lleguen a
 * la vez.
 *
 * Con el límite en 1.000 y 999 consumidos, cien envíos simultáneos leen `999`, los cien
 * pasan la comprobación, y los cien incrementan. La clínica acaba en 1.099 con un plan de
 * 1.000, y nadie se entera hasta la conciliación — si la hay.
 *
 * No es hipotético: un recordatorio masivo envía decenas de mensajes en el mismo segundo.
 *
 * ## Cómo se corrige
 *
 * Un solo `UPDATE` condicional hace de comprobación y de incremento a la vez:
 *
 * ```sql
 * UPDATE "UsageStats" SET "whatsappMessagesSent" = "whatsappMessagesSent" + 1
 *  WHERE "shopId" = $1 AND "month" = $2 AND "whatsappMessagesSent" < $3
 * ```
 *
 * PostgreSQL serializa las escrituras sobre la misma fila, así que la 1.001 no encuentra
 * fila que cumpla la condición y devuelve 0 filas afectadas. No hay ventana porque no hay
 * dos operaciones.
 *
 * ## Reservar, no solo contar
 *
 * `reserve` incrementa **antes** de enviar, y `release` lo deshace si el envío falla. Lo
 * contrario —contar al terminar— significa que un fallo de red deja el mensaje sin contar
 * y la cuota mal; y contar al empezar sin poder soltar deja consumida una unidad que nunca
 * se usó.
 *
 * `operationId` da idempotencia: un reintento de la misma operación no consume dos
 * unidades.
 */

import type { PrismaClient } from '@prisma/client';

export type UsageKind = 'whatsapp_message' | 'appointment';

export type ReservationResult =
  | { ok: true; reservationId: string; current: number; max: number }
  | { ok: false; code: 'QUOTA_EXCEEDED'; current: number; max: number; detail: string }
  | { ok: false; code: 'ALREADY_RESERVED'; reservationId: string };

const COLUMNA: Record<UsageKind, string> = {
  whatsapp_message: 'whatsappMessagesSent',
  appointment: 'appointmentsCreated',
};

/** Mes en curso en formato `YYYY-MM`. Es la clave de `UsageStats`. */
export function currentMonth(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Reserva una unidad de cuota.
 *
 * Devuelve `QUOTA_EXCEEDED` sin consumir nada cuando no hay sitio. **El límite se respeta
 * aunque lleguen mil peticiones a la vez**, que es la diferencia con comprobar y contar
 * por separado.
 *
 * `max === Infinity` (planes ilimitados) no toca la base: no hay nada que limitar y
 * escribir un contador que nadie lee solo añade contención.
 */
export async function reserveUsage(
  prisma: PrismaClient,
  ctx: { shopId: string },
  kind: UsageKind,
  max: number,
  opts: { operationId?: string; now?: Date } = {},
): Promise<ReservationResult> {
  const now = opts.now ?? new Date();
  const month = currentMonth(now);

  if (!Number.isFinite(max)) {
    return { ok: true, reservationId: opts.operationId ?? 'unlimited', current: 0, max };
  }

  // Idempotencia: el mismo `operationId` no consume dos veces. Importa porque la outbox
  // reintenta, y un reintento no es un mensaje nuevo.
  if (opts.operationId) {
    const ya = await prisma.usageReservation.findFirst({
      where: { shopId: ctx.shopId, operationId: opts.operationId },
      select: { id: true, releasedAt: true },
    });
    if (ya && !ya.releasedAt) {
      return { ok: false, code: 'ALREADY_RESERVED', reservationId: ya.id };
    }
  }

  // La fila del mes debe existir para que el UPDATE condicional tenga algo que tocar.
  //
  // `ON CONFLICT DO NOTHING` y no el `upsert` de Prisma: ese hace SELECT y luego INSERT,
  // así que veinte peticiones simultáneas para un mes nuevo leen «no existe», las veinte
  // insertan, y diecinueve revientan contra la clave única. Lo descubrió el test de
  // concurrencia sobre citas — el escenario de un alta con varias reservas a la vez.
  //
  // `id` se genera aquí porque el SQL directo no pasa por los valores por defecto de
  // Prisma. `gen_random_ulid()` no existe en PostgreSQL estándar, así que se compone con
  // `gen_random_uuid()`, que sí.
  await prisma.$executeRawUnsafe(
    `INSERT INTO "UsageStats"
       ("id", "shopId", "month", "whatsappMessagesSent", "appointmentsCreated",
        "professionalsCount", "createdAt", "updatedAt")
     VALUES (gen_random_uuid()::text, $1, $2, 0, 0, 0, NOW(), NOW())
     ON CONFLICT ("shopId", "month") DO NOTHING`,
    ctx.shopId, month,
  );

  const col = COLUMNA[kind];

  // El UPDATE condicional. Comprobación e incremento en una sola operación: PostgreSQL
  // serializa las escrituras sobre la fila, así que la que sobra no encuentra fila que
  // cumpla la condición.
  const afectadas = await prisma.$executeRawUnsafe(
    `UPDATE "UsageStats"
        SET "${col}" = "${col}" + 1, "updatedAt" = NOW()
      WHERE "shopId" = $1 AND "month" = $2 AND "${col}" < $3`,
    ctx.shopId, month, max,
  );

  if (afectadas === 0) {
    const actual = await prisma.usageStats.findUnique({
      where: { shopId_month: { shopId: ctx.shopId, month } },
      select: { whatsappMessagesSent: true, appointmentsCreated: true },
    });

    const current = kind === 'whatsapp_message'
      ? actual?.whatsappMessagesSent ?? 0
      : actual?.appointmentsCreated ?? 0;

    return {
      ok: false,
      code: 'QUOTA_EXCEEDED',
      current,
      max,
      detail: `Se alcanzó el límite del plan: ${current} de ${max} este mes.`,
    };
  }

  const r = await prisma.usageReservation.create({
    data: {
      shopId: ctx.shopId,
      month,
      kind,
      operationId: opts.operationId ?? null,
      reservedAt: now,
    },
    select: { id: true },
  });

  const tras = await prisma.usageStats.findUnique({
    where: { shopId_month: { shopId: ctx.shopId, month } },
    select: { whatsappMessagesSent: true, appointmentsCreated: true },
  });

  return {
    ok: true,
    reservationId: r.id,
    current: kind === 'whatsapp_message'
      ? tras?.whatsappMessagesSent ?? 0
      : tras?.appointmentsCreated ?? 0,
    max,
  };
}

/**
 * Confirma una reserva: la unidad se consumió de verdad.
 *
 * No toca el contador —ya se incrementó al reservar— solo cierra la reserva para que no
 * la suelte nadie después. Separarlo de `reserve` permite distinguir «reservado y en
 * vuelo» de «reservado y entregado», que es lo que hace falta para conciliar.
 */
export async function commitUsage(
  prisma: PrismaClient,
  ctx: { shopId: string },
  reservationId: string,
  now: Date = new Date(),
): Promise<{ committed: boolean }> {
  const r = await prisma.usageReservation.updateMany({
    where: { id: reservationId, shopId: ctx.shopId, committedAt: null, releasedAt: null },
    data: { committedAt: now },
  });
  return { committed: r.count === 1 };
}

/**
 * Suelta una reserva que no llegó a usarse.
 *
 * Devuelve la unidad al contador. Sin esto, un fallo de red dejaría consumida una cuota
 * que nadie gastó, y la clínica pagaría por mensajes que no salieron.
 *
 * **No suelta una reserva ya confirmada**: eso descontaría una unidad que sí se usó.
 */
export async function releaseUsage(
  prisma: PrismaClient,
  ctx: { shopId: string },
  reservationId: string,
  now: Date = new Date(),
): Promise<{ released: boolean }> {
  const r = await prisma.usageReservation.findFirst({
    where: { id: reservationId, shopId: ctx.shopId },
    select: { id: true, kind: true, month: true, committedAt: true, releasedAt: true },
  });

  if (!r || r.committedAt || r.releasedAt) return { released: false };

  const marcada = await prisma.usageReservation.updateMany({
    where: { id: reservationId, shopId: ctx.shopId, committedAt: null, releasedAt: null },
    data: { releasedAt: now },
  });

  // Solo devuelve la unidad quien ganó la carrera por marcarla, para que dos llamadas
  // simultáneas no descuenten dos veces.
  if (marcada.count !== 1) return { released: false };

  const col = COLUMNA[r.kind as UsageKind];

  // `GREATEST(…, 0)`: el contador no puede quedar negativo ni siquiera ante un dato
  // inconsistente. Un negativo haría que la cuota pareciera infinita.
  await prisma.$executeRawUnsafe(
    `UPDATE "UsageStats"
        SET "${col}" = GREATEST("${col}" - 1, 0), "updatedAt" = NOW()
      WHERE "shopId" = $1 AND "month" = $2`,
    ctx.shopId, r.month,
  );

  return { released: true };
}
