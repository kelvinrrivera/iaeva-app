/**
 * Despachador de la outbox (T15).
 *
 * La pieza que faltaba: `enqueueMessage` escribía en la cola y `claimOutboxMessage` sabía
 * reclamar, pero **nada consumía**. Los mensajes se acumulaban sin salir, y la cola parecía
 * funcionar porque escribir siempre funciona.
 *
 * ## Las dos reglas que definen este módulo
 *
 * **1. El consentimiento se revalida aquí, no al encolar.** El plan lo exige (MSG-03) y la
 * razón es temporal: entre encolar y enviar pueden pasar horas —o 48, en un seguimiento—,
 * y una baja en ese intervalo tiene que impedir la salida. Comprobarlo al encolar
 * autorizaría un envío con un permiso que ya no existe.
 *
 * **2. HTTP 200 no es entrega.** Un 200 de Meta significa «acepté tu petición», no «el
 * mensaje llegó». La confirmación real llega por webhook de estado. Por eso el éxito aquí
 * marca `sent`, no `delivered`, y un fallo de red tras enviar marca `unknown`: no se sabe
 * si salió, y reintentar podría duplicar el mensaje a un paciente.
 *
 * ## Qué no hace
 *
 * No decide el contenido ni la plantilla: eso viene en el `payload` de quien encoló. No
 * conoce los recorridos de seguimiento ni los casos. Es transporte, y mantenerlo así es lo
 * que permite que un solo despachador sirva a recordatorios, seguimientos y ofertas.
 */

import type { PrismaClient } from '@prisma/client';
import {
  claimOutboxMessage,
  markSent,
  markFailed,
  markUnknown,
  markBlocked,
  type ClaimedMessage,
} from './outbox';
import { canContact, type Purpose, type Channel } from '@/lib/privacy/consent';
import { checkKillSwitch } from '@/lib/monitoring/kill-switch';
import {
  reserveUsage, commitUsage, releaseUsage,
} from '@/lib/billing/usage-reservation';
import { getPlanLimits } from '@/lib/plan-enforcement';
import { phoneLookupVariants } from '@/lib/phone';

export interface DispatchResult {
  claimed: number;
  sent: number;
  failed: number;
  /** Estado incierto: exige conciliación, nunca reintento automático. */
  unknown: number;
  /** Bloqueados por falta de permiso vigente o por un interruptor de emergencia. */
  blocked: number;
}

/**
 * Cómo se entrega un mensaje.
 *
 * Se inyecta para que el worker sea probable sin tocar un proveedor real: una prueba que
 * necesite red no se ejecuta en CI, y una que no pruebe el transporte no demuestra nada.
 */
export type Transport = (message: ClaimedMessage) => Promise<TransportOutcome>;

export type TransportOutcome =
  | { kind: 'sent'; providerMessageId?: string }
  | { kind: 'failed'; error: string; retryable: boolean }
  /** Se envió la petición y no se supo el resultado. Ver la nota de cabecera. */
  | { kind: 'unknown'; error: string };

export interface DispatchOptions {
  workerId: string;
  /** Máximo de mensajes por ciclo. Acota el tiempo de una ejecución de cron. */
  limit?: number;
  shopId?: string;
  /** Solo este mensaje: lo que escribe una persona sale en el momento, sin esperar al cron. */
  messageId?: string;
  transport: Transport;
  now?: Date;
}

/**
 * Resuelve el cliente destinatario para revalidar su permiso.
 *
 * Busca por teléfono dentro del tenant. Si no aparece, **no se asume que se puede
 * contactar**: se bloquea. Un destinatario que no está en la base es un dato que nadie ha
 * verificado.
 */
async function resolveClientId(
  prisma: PrismaClient,
  shopId: string,
  recipient: string,
): Promise<string | null> {
  const client = await prisma.client.findFirst({
    // La ficha puede tener el número con otro formato que el de WhatsApp.
    where: { shopId, phoneNumber: { in: phoneLookupVariants(recipient.replace(/\D/g, ''), recipient) } },
    select: { id: true },
  });
  return client?.id ?? null;
}

/** Mensaje de la bandeja al que corresponde este envío, si lo escribió una persona. */
export function inboxMessageIdOf(message: { payload: unknown }): string | null {
  const id = (message.payload as { inboxMessageId?: unknown } | null)?.inboxMessageId;
  return typeof id === 'string' ? id : null;
}

/**
 * Lleva el resultado a la bandeja. Sin esto, un mensaje rechazado se queda como «enviado» y
 * la clínica cree que el paciente lo recibió; y sin el id de Meta no se le pueden aplicar
 * después los recibos de entregado y leído.
 */
async function settleInboxMessage(prisma: PrismaClient, message: ClaimedMessage, outcome: TransportOutcome): Promise<void> {
  const id = inboxMessageIdOf(message);
  if (!id) return;
  await prisma.inboxMessage.updateMany({
    where: { id, shopId: message.shopId },
    data: outcome.kind === 'sent'
      ? { providerMessageId: outcome.providerMessageId ?? null }
      : { deliveryStatus: outcome.kind === 'unknown' ? 'unknown' : 'failed', failureReason: outcome.error.slice(0, 300) },
  }).catch((e) => console.error('[outbox] No se pudo anotar el envío en la bandeja', { id, error: e instanceof Error ? e.message : String(e) }));
}

/** Motivo de un bloqueo, dicho a quien escribió el mensaje. */
const blockedForStaff = (reason: string): string =>
  reason.startsWith('killswitch') ? 'El envío de mensajes está detenido ahora mismo.'
  : reason.startsWith('Cuota') ? reason
  : 'No se puede escribir a este número desde la clínica.';

/** Finalidades reconocidas. Una desconocida no se envía: falla cerrado. */
const KNOWN_PURPOSES: ReadonlySet<string> = new Set<Purpose>([
  'service', 'transactional', 'marketing', 'analytics', 'audio', 'training',
]);

/**
 * Procesa mensajes pendientes hasta agotar la cola o el límite.
 *
 * Devuelve el recuento para que el cron registre un resultado honesto: un ciclo que envía
 * diez y falla en dos no es un éxito, y `itemsErrors` lo refleja (T29).
 */
export async function dispatchOutbox(
  prisma: PrismaClient,
  opts: DispatchOptions,
): Promise<DispatchResult> {
  const limit = Math.min(opts.limit ?? 25, 100);
  const result: DispatchResult = {
    claimed: 0, sent: 0, failed: 0, unknown: 0, blocked: 0,
  };

  for (let i = 0; i < limit; i++) {
    const message = await claimOutboxMessage(prisma, opts.workerId, {
      shopId: opts.shopId,
      id: opts.messageId,
    });

    // Cola vacía: no hay más trabajo en este ciclo.
    if (!message) break;
    result.claimed += 1;

    // ── Revalidación del permiso, justo antes de enviar (MSG-03) ──────────────
    const blocked = await isBlocked(prisma, message);
    if (blocked) {
      // No es un fallo del transporte: es una decisión, y reintentarla no la cambiaría.
      await markBlocked(prisma, message.id, blocked);
      await settleInboxMessage(prisma, message, { kind: 'failed', error: blockedForStaff(blocked), retryable: false });
      result.blocked += 1;
      continue;
    }

    // ── Cuota del plan (T14 / BILL-04) ───────────────────────────────────────
    //
    // Se **reserva antes de enviar**, no se cuenta después. Contar al terminar significa
    // que un fallo de red deja el mensaje sin contar y la cuota mal; y comprobar primero
    // y contar luego deja una ventana en la que caben todos los envíos simultáneos — un
    // recordatorio masivo manda decenas en el mismo segundo.
    //
    // `operationId` es el id del mensaje: un reintento de la outbox no consume dos
    // unidades.
    const quota = await reserveForMessage(prisma, message);

    if (quota.blocked) {
      // No es un fallo del transporte: es el plan. Reintentarlo no lo cambia, así que se
      // bloquea en vez de dejarlo girando en la cola.
      await markBlocked(prisma, message.id, quota.blocked);
      await settleInboxMessage(prisma, message, { kind: 'failed', error: blockedForStaff(quota.blocked), retryable: false });
      result.blocked += 1;
      continue;
    }

    // ── Transporte ────────────────────────────────────────────────────────────
    let outcome: TransportOutcome;
    try {
      outcome = await opts.transport(message);
    } catch (error) {
      // Una excepción del transporte no dice si el mensaje salió. Tratarla como fallo
      // reintentable podría duplicar el mensaje a un paciente.
      outcome = {
        kind: 'unknown',
        error: error instanceof Error ? error.message : String(error),
      };
    }

    // Lo que escribió una persona no se reintenta solo: ve el fallo y decide si lo repite.
    if (outcome.kind === 'failed' && inboxMessageIdOf(message)) outcome = { ...outcome, retryable: false };
    await settleInboxMessage(prisma, message, outcome);

    if (outcome.kind === 'sent') {
      // `sent`, no `delivered`: la entrega la confirma el webhook de estado. Sin id del
      // proveedor no habría con qué conciliar, así que se guarda una marca propia.
      await markSent(prisma, message.id, outcome.providerMessageId ?? `local:${message.id}`);
      if (quota.reservationId) {
        await commitUsage(prisma, { shopId: message.shopId }, quota.reservationId)
          .catch(() => null);
      }
      result.sent += 1;
    } else if (outcome.kind === 'unknown') {
      await markUnknown(prisma, message.id, outcome.error);
      // **La reserva NO se suelta.** No se sabe si el mensaje salió; devolverlo a la
      // cuota permitiría enviar uno de más si en realidad se entregó, y Meta lo habría
      // facturado igual. Queda reservado hasta la conciliación.
      result.unknown += 1;
    } else {
      // `retryable: false` es una decisión del transporte —una plantilla rechazada no
      // mejora reintentando—, así que se trata como bloqueo y no como fallo.
      if (outcome.retryable) {
        await markFailed(prisma, message.id, outcome.error);
      } else {
        await markBlocked(prisma, message.id, outcome.error);
      }

      // Falló con certeza: la unidad vuelve a la cuota. Sin esto, la clínica pagaría por
      // mensajes que no salieron.
      if (quota.reservationId) {
        await releaseUsage(prisma, { shopId: message.shopId }, quota.reservationId)
          .catch(() => null);
      }
      result.failed += 1;
    }
  }

  return result;
}

/**
 * Reserva una unidad de cuota para este mensaje.
 *
 * Devuelve `blocked` con el motivo cuando el plan no da más, o `reservationId` cuando la
 * reserva salió. `reservationId: null` sin bloqueo significa plan ilimitado: no hay nada
 * que reservar ni que soltar después.
 *
 * Un fallo al leer el plan **no bloquea el envío**. La cuota es un límite comercial, no
 * una protección del paciente: dejar a alguien sin su recordatorio porque no se pudo
 * consultar una tabla de facturación sería el peor intercambio posible.
 */
async function reserveForMessage(
  prisma: PrismaClient,
  message: ClaimedMessage,
): Promise<{ blocked: string | null; reservationId: string | null }> {
  try {
    const shop = await prisma.shop.findUnique({
      where: { id: message.shopId },
      select: { plan: true },
    });
    if (!shop) return { blocked: null, reservationId: null };

    const max = getPlanLimits(shop.plan).maxWhatsAppMessages;
    if (!Number.isFinite(max)) return { blocked: null, reservationId: null };

    const r = await reserveUsage(
      prisma,
      { shopId: message.shopId },
      'whatsapp_message',
      max,
      { operationId: message.id },
    );

    if (r.ok) return { blocked: null, reservationId: r.reservationId };

    if (r.code === 'ALREADY_RESERVED') {
      // Reintento del mismo mensaje: la unidad ya está reservada, se sigue adelante.
      return { blocked: null, reservationId: r.reservationId };
    }

    return {
      blocked: `Cuota del plan agotada: ${r.current} de ${r.max} mensajes este mes.`,
      reservationId: null,
    };
  } catch {
    // Ver la nota de cabecera: la cuota no puede dejar a un paciente sin su recordatorio.
    return { blocked: null, reservationId: null };
  }
}

/**
 * ¿Debe bloquearse este mensaje?
 *
 * Devuelve el motivo, o `null` si puede salir. Falla cerrado en todos los caminos: sin
 * destinatario identificable, sin finalidad reconocida o sin permiso, no se envía.
 */
async function isBlocked(
  prisma: PrismaClient,
  message: ClaimedMessage,
): Promise<string | null> {
  // T29: interruptor de emergencia, antes que nada.
  //
  // Se comprueba primero porque es lo que alguien acaba de pulsar para detener un
  // incidente: mirar el consentimiento antes sería trabajo sobre un envío que no va a
  // salir, y retrasaría el efecto de la parada.
  //
  // Dos comprobaciones: el envío por WhatsApp en general, y la finalidad concreta —así
  // detener `marketing` no detiene los recordatorios, que es el punto de la tarea.
  const envio = await checkKillSwitch(prisma, 'whatsapp_send', { shopId: message.shopId });
  if (!envio.allowed) return `killswitch:whatsapp_send`;

  const porFinalidad = await checkKillSwitch(prisma, message.purpose, {
    shopId: message.shopId,
  });
  if (!porFinalidad.allowed) return `killswitch:${message.purpose}`;

  if (!KNOWN_PURPOSES.has(message.purpose)) {
    return 'unknown_purpose';
  }

  // Respuesta escrita por una persona en una conversación que existe. Quien escribe a la
  // clínica puede no tener ficha todavía, y hay que poder contestarle.
  if (message.purpose === 'service' && inboxMessageIdOf(message)) {
    const conversation = await prisma.whatsAppConversation.findUnique({
      where: { phoneNumber_shopId: { phoneNumber: message.recipient, shopId: message.shopId } },
      select: { id: true },
    });
    if (conversation) return null;
  }

  const clientId = await resolveClientId(prisma, message.shopId, message.recipient);
  if (!clientId) {
    // Un número que no corresponde a ningún paciente del tenant. Puede ser un dato viejo
    // o un error de captura; en ambos casos enviarle un mensaje de salud sería peor.
    return 'unknown_recipient';
  }

  const decision = await canContact(
    prisma,
    { shopId: message.shopId },
    clientId,
    message.purpose as Purpose,
    message.channel as Channel,
  );

  return decision.allowed ? null : decision.reasonCode.toLowerCase();
}
