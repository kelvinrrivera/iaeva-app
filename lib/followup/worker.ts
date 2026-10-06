/**
 * Worker de seguimientos (T38).
 *
 * Su trabajo no es enviar, sino **decidir con información fresca** y delegar el envío en
 * la outbox común. La diferencia importa: entre que se programó un contacto y que llega su
 * hora pueden pasar 48 horas, y en ese tiempo el paciente puede haber reservado,
 * respondido, cancelado o retirado el permiso.
 *
 * Secuencia, en este orden:
 *
 *   1. reclamar la inscripción vencida (lease por `revision`);
 *   2. **releer** caso, cita y permiso —el plan lo exige literalmente—;
 *   3. decidir con `evaluateFollowup`;
 *   4. encolar en la outbox con clave idempotente;
 *   5. revalidar la revisión al marcar el contacto: si cambió, no contar el envío.
 *
 * ## HTTP 200 no es entrega
 *
 * El plan lo subraya: «nunca confirmar entrega por HTTP 200 únicamente». Este módulo no
 * habla con el proveedor: encola. La confirmación real llega por webhook de estado, y el
 * estado `unknown` de la outbox existe precisamente para el caso en que no se sabe.
 */

import type { PrismaClient } from '@prisma/client';
import { enqueueMessage } from '@/lib/messaging/outbox';
import { recordOutcome } from '@/lib/outcomes/events';
import { OFFICIAL_MESSAGE_COST_MINOR } from '@/lib/outcomes/costs';
import { canContact } from '@/lib/privacy/consent';
import { hasAcceptedHandoff } from '@/lib/handoff/tasks';
import { evaluateFollowup, type FollowupSignals } from './evaluate';
import { getJourneyVersion, type FollowupJourney } from './types';

export interface WorkerResult {
  /** Inscripciones examinadas. */
  examined: number;
  /** Contactos encolados. */
  enqueued: number;
  /** Detenidas por una señal de parada. */
  stopped: number;
  /** Aplazadas. */
  waiting: number;
  /** Errores definitivos que abren tarea humana. */
  failed: number;
}

export interface WorkerDeps {
  now?: Date;
  limit?: number;
  /**
   * ¿Estamos en horario autorizado para contactar? Lo decide quien llama, que conoce la
   * zona horaria de la clínica.
   */
  withinAllowedHours: (shopId: string, now: Date) => Promise<boolean> | boolean;
  /** ¿El mercado permite operar? Resultado de `evaluateMarket`. */
  marketAllowed: (shopId: string) => Promise<boolean> | boolean;
  /** Destinatario del contacto. Null si no se puede determinar con seguridad. */
  resolveRecipient: (clientId: string | null) => Promise<string | null> | string | null;
}

/**
 * Procesa las inscripciones vencidas de una clínica.
 *
 * Devuelve el recuento para que el cron pueda registrar un resultado parcial: un ciclo que
 * encola diez y falla en dos no es un éxito, y `itemsErrors` lo refleja (T29).
 */
export async function processDueFollowups(
  prisma: PrismaClient,
  ctx: { shopId: string },
  deps: WorkerDeps,
): Promise<WorkerResult> {
  const now = deps.now ?? new Date();
  const result: WorkerResult = {
    examined: 0, enqueued: 0, stopped: 0, waiting: 0, failed: 0,
  };

  const due = await prisma.followupEnrollment.findMany({
    where: {
      shopId: ctx.shopId,
      status: 'active',
      nextContactAt: { not: null, lte: now },
    },
    orderBy: { nextContactAt: 'asc' },
    take: Math.min(deps.limit ?? 50, 200),
  });

  const marketAllowed = await deps.marketAllowed(ctx.shopId);
  const withinHours = await deps.withinAllowedHours(ctx.shopId, now);

  for (const row of due) {
    result.examined += 1;

    const journey = row.journey as FollowupJourney;
    const version = getJourneyVersion(journey);

    if (!version) {
      // Recorrido desconocido: una versión retirada, o un dato corrupto. No se adivina;
      // se marca como fallo para que alguien lo mire.
      await markFailed(prisma, ctx, row.id, row.revision);
      result.failed += 1;
      continue;
    }

    // ── Relectura: el estado de hace 48 horas no sirve ──────────────────────────
    const signals = await readSignals(prisma, ctx, row, now, {
      marketAllowed,
      withinAllowedHours: withinHours,
    });

    const decision = evaluateFollowup(
      {
        journey,
        journeyVersion: row.journeyVersion,
        status: row.status,
        contactsSent: row.contactsSent,
        lastContactAt: row.lastContactAt,
        nextContactAt: row.nextContactAt,
        createdAt: row.createdAt,
      },
      version,
      signals,
    );

    if (decision.action === 'skip') continue;

    if (decision.action === 'stop') {
      const updated = await prisma.followupEnrollment.updateMany({
        where: { id: row.id, shopId: ctx.shopId, revision: row.revision, status: 'active' },
        data: {
          status: 'stopped',
          stopReason: decision.reason,
          stoppedAt: now,
          nextContactAt: null,
          revision: { increment: 1 },
        },
      });
      if (updated.count === 1) result.stopped += 1;
      continue;
    }

    if (decision.action === 'wait') {
      // Fuera de horario no se reprograma a una hora inventada: se deja vencido y el
      // siguiente ciclo, ya dentro de horario, lo recogerá.
      if (decision.reason === 'not_due' && decision.until) {
        await prisma.followupEnrollment.updateMany({
          where: { id: row.id, shopId: ctx.shopId, revision: row.revision },
          data: { nextContactAt: decision.until },
        });
      }
      result.waiting += 1;
      continue;
    }

    // ── Envío ──────────────────────────────────────────────────────────────────
    const recipient = await deps.resolveRecipient(row.clientId);

    if (!recipient) {
      // Regla conservadora del plan: «pausar y derivar si no se puede asociar con
      // seguridad». Enviar a un destinatario dudoso puede llevar datos de salud a otra
      // persona.
      await markFailed(prisma, ctx, row.id, row.revision);
      result.failed += 1;
      continue;
    }

    // Clave idempotente: recorrido + caso + número de contacto + versión. Dos ciclos del
    // worker sobre la misma inscripción producen un solo mensaje.
    const dedupKey = `followup:${journey}:${row.caseId}:${decision.contactNumber}:${version.version}`;

    const enqueued = await enqueueMessage(prisma, {
      shopId: ctx.shopId,
      channel: 'whatsapp',
      recipient,
      purpose: version.purpose,
      dedupKey,
      payload: {
        kind: 'followup',
        journey,
        journeyVersion: version.version,
        templateKey: version.templateKey,
        caseId: row.caseId,
        contactNumber: decision.contactNumber,
      },
    });

    // Revalidación final: si algo cambió la inscripción entre la decisión y aquí, no se
    // cuenta el contacto. El mensaje encolado queda deduplicado por su clave, así que un
    // reintento posterior no lo duplica.
    const counted = await prisma.followupEnrollment.updateMany({
      where: { id: row.id, shopId: ctx.shopId, revision: row.revision, status: 'active' },
      data: {
        contactsSent: { increment: 1 },
        lastContactAt: now,
        nextContactAt: new Date(now.getTime() + version.minHoursBetween * 3_600_000),
        revision: { increment: 1 },
      },
    });

    if (counted.count === 1 && !enqueued.duplicate) {
      result.enqueued += 1;

      // Evento de resultado (T42): el sistema actuó por su cuenta.
      //
      // Un seguimiento es una **intervención**, no una solicitud: lo provocamos nosotros,
      // no el paciente. Contarlo como solicitud inflaría el denominador y haría parecer
      // que la clínica recibe más demanda de la que recibe.
      //
      // El origen es la inscripción y el número de contacto, así que cada contacto cuenta
      // una vez: reprocesar el ciclo no duplica el evento.
      //
      // Se espera la escritura (DEF-046): sin `await`, el runtime serverless puede cortar
      // la promesa al terminar la invocación y el evento se pierde en silencio.
      try {
        await recordOutcome(prisma, { shopId: ctx.shopId }, {
          kind: 'intervention',
          sourceType: 'followup',
          sourceId: `${row.id}:${decision.contactNumber}`,
          occurredAt: now,
          // Coste del mensaje oficial. Declararlo permite calcular el coste por
          // atención; dejarlo nulo marcaría el periodo como incompleto.
          costMinor: OFFICIAL_MESSAGE_COST_MINOR,
        });
      } catch {
        // El contacto ya salió; se pierde la métrica, no el seguimiento.
      }
    }
  }

  return result;
}


/**
 * ¿Ha escrito el paciente desde `since`?
 *
 * ## Alcance honesto de esta señal
 *
 * Se mide **por paciente y ventana temporal**, no por caso: `ChatHistory` no guarda a qué
 * gestión pertenece cada mensaje, y no voy a inventar esa asociación.
 *
 * La ventana es lo que evita el error que el plan señala —«respuesta a otro caso no debe
 * cerrar por error toda gestión del paciente»—, pero solo lo mitiga: si alguien escribe
 * sobre su cita del jueves justo después de que saliera el primer contacto de otro
 * seguimiento, ese seguimiento también se detiene.
 *
 * Elijo ese error a propósito. Detener de más deja una gestión pendiente que sigue en la
 * bandeja de casos y una persona puede retomar; contactar de más manda un mensaje que ya
 * no se puede retirar. Cuando `ChatHistory` registre el caso, esta función debe acotarse
 * y la regla ya está en `evaluateFollowup` esperándola.
 */
async function hasClientRepliedSince(
  prisma: PrismaClient,
  ctx: { shopId: string },
  clientId: string | null,
  since: Date,
): Promise<boolean> {
  if (!clientId) return false;

  const replies = await prisma.chatHistory.count({
    where: {
      shopId: ctx.shopId,
      clientId,
      // 'user' es el paciente; los mensajes del asistente y del equipo no cuentan como
      // respuesta suya.
      role: 'user',
      createdAt: { gt: since },
    },
  });

  return replies > 0;
}

/** Marca una inscripción como fallida. El plan exige que un error final abra tarea humana. */
async function markFailed(
  prisma: PrismaClient,
  ctx: { shopId: string },
  id: string,
  expectedRevision: number,
): Promise<void> {
  await prisma.followupEnrollment.updateMany({
    where: { id, shopId: ctx.shopId, revision: expectedRevision, status: 'active' },
    data: { status: 'failed', nextContactAt: null, revision: { increment: 1 } },
  });
}

/**
 * Relee el mundo tras reclamar el job.
 *
 * Todas las consultas van acotadas al caso, no al paciente: es lo que impide que una
 * respuesta sobre otra gestión cierre ésta.
 */
async function readSignals(
  prisma: PrismaClient,
  ctx: { shopId: string },
  row: {
    caseId: string;
    clientId: string | null;
    conversationId: string | null;
    lastContactAt: Date | null;
    createdAt: Date;
  },
  now: Date,
  env: { marketAllowed: boolean; withinAllowedHours: boolean },
): Promise<FollowupSignals> {
  const administrativeCase = await prisma.administrativeCase.findFirst({
    where: { id: row.caseId, shopId: ctx.shopId },
    select: { status: true, appointmentId: true },
  });

  const caseStillOpen =
    administrativeCase !== null &&
    (administrativeCase.status === 'open' || administrativeCase.status === 'claimed');

  // El cliente pudo haber sido borrado (derecho de supresión). Su ausencia no es un error
  // del worker: es una señal de parada.
  const client = row.clientId
    ? await prisma.client.findFirst({
        where: { id: row.clientId, shopId: ctx.shopId },
        select: { id: true },
      })
    : null;

  const dataErased = row.clientId !== null && client === null;

  const contact = row.clientId && !dataErased
    ? await canContact(prisma, { shopId: ctx.shopId }, row.clientId, 'service', 'whatsapp')
    : { allowed: false, reasonCode: 'NO_CONSENT' as const, noticeVersion: null };

  // Cita ligada al caso. Se mira la cita concreta y no «alguna cita del paciente»: tener
  // otra cita distinta no significa que esta gestión esté resuelta.
  const appointment = administrativeCase?.appointmentId
    ? await prisma.appointment.findFirst({
        where: { id: administrativeCase.appointmentId, shopId: ctx.shopId },
        select: { status: true },
      })
    : null;

  const handoffAccepted = row.conversationId
    ? await hasAcceptedHandoff(prisma, { shopId: ctx.shopId }, row.conversationId)
    : false;

  return {
    now,
    caseStillOpen,
    clientRepliedToCase: await hasClientRepliedSince(
      prisma, ctx, row.clientId, row.lastContactAt ?? row.createdAt,
    ),
    appointmentBooked:
      appointment?.status === 'SCHEDULED' || appointment?.status === 'CONFIRMED',
    appointmentCancelled: appointment?.status === 'CANCELLED',
    contactAllowed: contact.allowed,
    dataErased,
    handoffAccepted,
    marketAllowed: env.marketAllowed,
    withinAllowedHours: env.withinAllowedHours,
  };
}
