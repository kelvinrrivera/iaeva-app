/**
 * IAEVA → programa de la clínica: apunta, mueve, confirma y anula citas.
 *
 * Tres reglas:
 *
 *  1. **Manda el programa.** Antes de dar una hora se mira su agenda en ese momento. Si allí
 *     no está libre, aquí tampoco.
 *  2. **Si no contesta, la reserva no se pierde.** La cita queda aquí y se reintenta desde el
 *     cron, buscando antes si ya llegó a crearse, para no apuntarla dos veces.
 *  3. **Lo que no se puede arreglar solo, se avisa.** Queda en `CONFLICT`, con un pendiente
 *     para el equipo, y nadie lo sobrescribe.
 */
import type { Appointment, PmsAppointmentLink, PrismaClient } from '@prisma/client';
import { toZonedIso, zonedTimeToInstant } from '@/lib/time/zoned';
import { createCase } from '@/lib/cases/service';
import { PMS_LABEL, PmsError, type PmsClient, type PmsProvider } from './client';
import { clientFor, errorKind, linkedProfessional, type LinkedPro } from './connection';
import { findChair, roundUp, toMinutes, type OwnSlot } from './grid';
import { findOrCreatePatient } from './patient';

/** Quien reserva está esperando: todo lo que se hable con el programa cabe en esto. */
const INTERACTIVE_MS = 15_000;
/** Mientras una petición está en marcha, el cron no toca esa cita. */
const CLAIM_MS = 2 * 60_000;
const MAX_ATTEMPTS = 12;

const backoff = (attempts: number, now = Date.now()) => new Date(now + Math.min(60, 2 ** attempts) * 60_000);
const refOf = (appointmentId: string) => `IAEVA ref ${appointmentId.slice(-10)}`;

interface Place { date: string; time: string; start: number; minutes: number }

/** Hora local de la cita y minutos que ocupa en su agenda, que va por casillas. */
function placeOf(pro: LinkedPro, startsAt: Date, minutes: number): Place {
  const local = toZonedIso(startsAt, pro.connection.shop.timezone);
  const time = local.slice(11, 16);
  return { date: local.slice(0, 10), time, start: toMinutes(time), minutes: roundUp(minutes, pro.intervalMinutes) };
}
const minutesOf = (a: Pick<Appointment, 'startTime' | 'endTime'>) => Math.round((+a.endTime - +a.startTime) / 60_000);

function ownSlot(pro: LinkedPro, link: PmsAppointmentLink | null | undefined, date: string): OwnSlot | undefined {
  if (!link?.externalId || !link.pushedStart || !link.pushedMinutes || link.pushedStatus === 'CANCELLED') return undefined;
  if (link.pushedProfessionalId !== pro.professionalId) return undefined;
  const p = placeOf(pro, link.pushedStart, link.pushedMinutes);
  return p.date === date ? { chairId: link.pushedChairId, start: p.start, end: p.start + link.pushedMinutes } : undefined;
}

async function chairAt(client: PmsClient, pro: LinkedPro, place: Place, own?: OwnSlot): Promise<number | null> {
  const day = (await client.agenda(pro, place.date, place.date)).get(place.date);
  return day ? findChair(day, place.start, place.minutes, pro.intervalMinutes, own) : null;
}

/**
 * ¿Está libre esa hora en el programa de la clínica? Para comprobarlo antes de decirle que
 * sí a alguien. Sin conexión, o si no contesta, `true`: lo demás ya lo miran los bloqueos.
 */
export async function pmsSlotFree(
  db: PrismaClient,
  args: { shopId: string; professionalId: string; startsAt: Date; minutes: number; ignoreAppointmentId?: string },
): Promise<boolean> {
  try {
    const pro = await linkedProfessional(db, args.shopId, args.professionalId);
    if (!pro) return true;
    const place = placeOf(pro, args.startsAt, args.minutes);
    const link = args.ignoreAppointmentId
      ? await db.pmsAppointmentLink.findUnique({ where: { appointmentId: args.ignoreAppointmentId } }) : null;
    const own = ownSlot(pro, link, place.date);
    const client = clientFor(pro.connection, AbortSignal.timeout(INTERACTIVE_MS));
    // Medilink no mueve: apunta la nueva y anula la vieja. Si se pisan, no se puede.
    if (own && !client.movesInPlace && place.start < own.end && place.start + place.minutes > own.start) return false;
    return (await chairAt(client, pro, place, own)) !== null;
  } catch (e) {
    console.error(`[pms] No se pudo comprobar la hora (${errorKind(e)})`);
    return true;
  }
}

/** Deja la cita como conflicto y avisa al equipo. Una vez por cita. */
export async function flagConflict(
  db: PrismaClient, conn: { shopId: string; provider: string }, link: Pick<PmsAppointmentLink, 'id' | 'appointmentId'>, reason: string,
): Promise<void> {
  const changed = await db.pmsAppointmentLink.updateMany({
    where: { id: link.id, state: { not: 'CONFLICT' } },
    data: { state: 'CONFLICT', lastError: reason, nextAttemptAt: null },
  });
  if (!changed.count) return;
  const exists = await db.appointment.findUnique({ where: { id: link.appointmentId }, select: { id: true, clientId: true } });
  await createCase(db, { shopId: conn.shopId, actorId: 'system:pms' }, {
    type: 'admin_question', reasonCode: 'pms_conflict', appointmentId: exists?.id ?? null, clientId: exists?.clientId ?? null,
    nextAction: `Una cita no coincide con ${PMS_LABEL[conn.provider as PmsProvider]}. Míralo en Ajustes, Integraciones, y corrígela en los dos sitios.`,
  }).catch(() => console.error('[pms] No se pudo avisar de un conflicto'));
}

async function fail(db: PrismaClient, link: Pick<PmsAppointmentLink, 'id' | 'attempts'>, e: unknown): Promise<void> {
  const kind = errorKind(e);
  if (kind === 'internal') console.error('[pms] Error inesperado', e instanceof Error ? e.name : '');
  // Un token caducado o el límite de peticiones no son culpa de esta cita: no agotan sus intentos.
  const waits = kind === 'auth' || kind === 'rate';
  await db.pmsAppointmentLink.update({
    where: { id: link.id },
    data: {
      state: 'PENDING', lastError: kind,
      ...(waits ? { nextAttemptAt: new Date(Date.now() + 10 * 60_000) }
        : { attempts: { increment: 1 }, nextAttemptAt: backoff(link.attempts) }),
    },
  });
}

type SendResult = 'sent' | 'taken' | 'refused';

/**
 * Apunta la cita. `chair` ya comprobado, si lo hay. Lanza `PmsError` si no contesta.
 * `refused`: la hora está libre pero no la quiso, así que no es que esté ocupada.
 */
async function sendCreate(
  db: PrismaClient, client: PmsClient, pro: LinkedPro, appt: Appointment, link: PmsAppointmentLink,
  opts: { chair?: number; replaces?: number } = {},
): Promise<SendResult> {
  const place = placeOf(pro, appt.startTime, minutesOf(appt));
  const chairId = opts.chair ?? await chairAt(client, pro, place);
  if (chairId === null) return 'taken';
  const patientId = link.patientExternalId ?? await findOrCreatePatient(client, { name: appt.clientName, phone: appt.clientWhatsApp });
  if (!link.patientExternalId) {
    await db.pmsAppointmentLink.update({ where: { id: link.id }, data: { patientExternalId: patientId } });
  }
  try {
    const created = await client.createAppointment({
      professionalId: pro.externalId, branchId: pro.branchId, chairId, patientId,
      date: place.date, time: place.time, minutes: place.minutes, comment: `Reservada con ${refOf(appt.id)}`,
    });
    await saveSent(db, link.id, pro, { externalId: created.id, chairId, start: appt.startTime, minutes: place.minutes, replaces: opts.replaces });
    return 'sent';
  } catch (e) {
    if (!(e instanceof PmsError) || e.kind !== 'rejected') throw e;
    return (await chairAt(client, pro, place)) === null ? 'taken' : 'refused';
  }
}

async function saveSent(
  db: PrismaClient, linkId: string, pro: LinkedPro, s: { externalId: number; chairId: number | null; start: Date; minutes: number; replaces?: number },
): Promise<void> {
  await db.pmsAppointmentLink.update({
    where: { id: linkId },
    data: {
      externalId: s.externalId, staleExternalId: s.replaces ?? null, pushedChairId: s.chairId, pushedStart: s.start, pushedMinutes: s.minutes,
      pushedProfessionalId: pro.professionalId, pushedStatus: 'SCHEDULED',
      state: 'SYNCED', attempts: 0, nextAttemptAt: null, lastError: null, checkedAt: new Date(),
    },
  });
}

export interface PmsReservation { pro: LinkedPro; client: PmsClient; chair?: number }

/**
 * Antes de guardar la cita aquí. `null`: no hay programa conectado. `'taken'`: allí está
 * ocupada. Si no contesta, se sigue adelante y se apuntará después.
 */
export async function preparePmsBooking(
  db: PrismaClient, args: { shopId: string; professionalId: string; startsAt: Date; minutes: number },
): Promise<PmsReservation | 'taken' | null> {
  try {
    const pro = await linkedProfessional(db, args.shopId, args.professionalId);
    if (!pro) return null;
    const client = clientFor(pro.connection, AbortSignal.timeout(INTERACTIVE_MS));
    try {
      const chair = await chairAt(client, pro, placeOf(pro, args.startsAt, args.minutes));
      return chair === null ? 'taken' : { pro, client, chair };
    } catch (e) {
      console.error(`[pms] Agenda sin leer al reservar (${errorKind(e)})`);
      return { pro, client };
    }
  } catch (e) {
    console.error(`[pms] Conexión ilegible al reservar (${e instanceof Error ? e.name : 'error'})`);
    return null;
  }
}

/** Con la cita ya guardada aquí. `'taken'` si se la quitaron mientras tanto. Nunca lanza. */
export async function completePmsBooking(db: PrismaClient, r: PmsReservation, appointmentId: string): Promise<'ok' | 'taken'> {
  let link: PmsAppointmentLink | null = null;
  try {
    link = await db.pmsAppointmentLink.create({
      data: { connectionId: r.pro.connectionId, appointmentId, nextAttemptAt: new Date(Date.now() + CLAIM_MS) },
    });
    const appt = await db.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
    const result = await sendCreate(db, r.client, r.pro, appt, link, { chair: r.chair });
    if (result === 'taken') {
      await db.pmsAppointmentLink.delete({ where: { id: link.id } });
      return 'taken';
    }
    if (result === 'refused') await flagConflict(db, r.pro.connection, link, 'refused');
    return 'ok';
  } catch (e) {
    if (link) await fail(db, link, e).catch(() => undefined);
    else console.error('[pms] No se pudo registrar la cita para enviarla');
    return 'ok';
  }
}

/** ¿Se llegó a crear en un intento que no contestó? `replaces`: la cita vieja, si era un cambio. */
async function recover(
  db: PrismaClient, client: PmsClient, pro: LinkedPro, link: PmsAppointmentLink, at: Date, replaces?: number,
): Promise<boolean> {
  const tz = pro.connection.shop.timezone;
  const found = (await client.appointmentsOn(toZonedIso(at, tz).slice(0, 10), pro.externalId))
    .find((a) => a.id !== replaces && a.comment.includes(refOf(link.appointmentId)) && !isCancelled(pro.connection, a));
  if (!found) return false;
  await saveSent(db, link.id, pro, {
    externalId: found.id, chairId: found.chairId, minutes: found.minutes, replaces,
    start: zonedTimeToInstant(found.date, toMinutes(found.time), tz),
  });
  return true;
}

export const isCancelled = (conn: { cancelStateIds: number[] }, a: { cancelled: boolean | null; stateId: number }) =>
  a.cancelled ?? conn.cancelStateIds.includes(a.stateId);

/**
 * Lleva al programa lo que haya cambiado en una cita: hora, profesional, confirmada o
 * anulada (también si se borró aquí). Llamarla de más no hace nada. Nunca lanza.
 */
export async function pushAppointmentChange(db: PrismaClient, appointmentId: string, deadline = INTERACTIVE_MS): Promise<void> {
  let link: PmsAppointmentLink | null = null;
  try {
    const row = await db.pmsAppointmentLink.findUnique({ where: { appointmentId }, include: { connection: true } });
    if (!row || row.connection.status !== 'active') return;
    const { connection: conn, ...rest } = row;
    link = rest;
    const appt = await db.appointment.findFirst({ where: { id: appointmentId, shopId: conn.shopId } });
    const gone = !appt || appt.status === 'CANCELLED';
    if (link.state === 'CONFLICT' && !gone) return;
    // La reserva todavía se está enviando desde otra petición; si se corta, la retoma el cron.
    if (!link.externalId && !link.lastError && link.nextAttemptAt && link.nextAttemptAt > new Date()) return;
    if (link.state !== 'PENDING' && !needsPush(link, appt, conn)) return;

    // Una sola petición a la vez por cita: la del cron y la de quien está esperando chocarían.
    const claimed = await db.pmsAppointmentLink.updateMany({
      where: { id: link.id, updatedAt: link.updatedAt }, data: { nextAttemptAt: new Date(Date.now() + CLAIM_MS) },
    });
    if (!claimed.count) return;

    const client = clientFor(conn, AbortSignal.timeout(deadline));
    // Quedó un intento sin terminar: puede que sí llegara.
    const unfinished = link.attempts > 0 || link.nextAttemptAt !== null;

    if (link.staleExternalId) {
      if (!conn.cancelStateId) return void await flagConflict(db, conn, link, 'no_cancel_state');
      await client.setState(link.staleExternalId, conn.cancelStateId);
      link = await db.pmsAppointmentLink.update({ where: { id: link.id }, data: { staleExternalId: null } });
    }

    if (gone) {
      // Un alta que no contestó pudo llegar a crearse.
      if (!link.externalId && appt) {
        const pro = await linkedProfessional(db, conn.shopId, appt.professionalId);
        if (pro && await recover(db, client, pro, link, appt.startTime)) {
          link = await db.pmsAppointmentLink.findUniqueOrThrow({ where: { id: link.id } });
        }
      }
      if (link.externalId && link.pushedStatus !== 'CANCELLED') {
        if (!conn.cancelStateId) return void await flagConflict(db, conn, link, 'no_cancel_state');
        await client.setState(link.externalId, conn.cancelStateId);
      }
      await settle(db, link.id, { pushedStatus: 'CANCELLED' });
      return;
    }

    const pro = await linkedProfessional(db, conn.shopId, appt.professionalId);
    if (!pro) return void await flagConflict(db, conn, link, 'professional_not_linked');

    if (!link.externalId || link.pushedStatus === 'CANCELLED') {
      if (link.externalId) {
        link = await db.pmsAppointmentLink.update({ where: { id: link.id }, data: { externalId: null, pushedStatus: null } });
      } else if (await recover(db, client, pro, link, appt.startTime)) {
        link = null;
      }
      if (link) {
        const result = await sendCreate(db, client, pro, appt, link);
        if (result !== 'sent') return void await flagConflict(db, conn, link, result);
      }
      link = await db.pmsAppointmentLink.findUniqueOrThrow({ where: { appointmentId } });
    }

    if (+appt.startTime !== +(link.pushedStart ?? 0) || appt.professionalId !== link.pushedProfessionalId) {
      const moved = await move(db, client, pro, appt, link, unfinished);
      if (moved !== 'sent') return void await flagConflict(db, conn, link, moved);
      link = await db.pmsAppointmentLink.findUniqueOrThrow({ where: { id: link.id } });
    }

    if (appt.status === 'CONFIRMED' && link.pushedStatus !== 'CONFIRMED') {
      if (conn.confirmStateId) await client.setState(link.externalId!, conn.confirmStateId);
      await settle(db, link.id, { pushedStatus: 'CONFIRMED' });
    }
    await settle(db, link.id, {});
  } catch (e) {
    if (!link) return void console.error('[pms] No se pudo leer el enlace de una cita');
    if (errorKind(e) === 'rejected' || link.attempts + 1 >= MAX_ATTEMPTS) {
      const conn = await db.pmsConnection.findUnique({ where: { id: link.connectionId } }).catch(() => null);
      if (conn) await flagConflict(db, conn, link, errorKind(e)).catch(() => undefined);
    } else {
      await fail(db, link, e).catch(() => undefined);
    }
  }
}

/** Cambia la hora o el profesional en el programa. */
async function move(
  db: PrismaClient, client: PmsClient, pro: LinkedPro, appt: Appointment, link: PmsAppointmentLink, unfinished: boolean,
): Promise<SendResult> {
  const place = placeOf(pro, appt.startTime, minutesOf(appt));
  const old = link.externalId!;
  const sent = { pushedStart: appt.startTime, pushedMinutes: place.minutes, pushedProfessionalId: pro.professionalId };

  if (!client.movesInPlace) {
    // Primero la nueva, después se anula la vieja: en medio nunca se queda sin cita.
    if (!(unfinished && await recover(db, client, pro, link, appt.startTime, old))) {
      const result = await sendCreate(db, client, pro, appt, link, { replaces: old });
      if (result !== 'sent') return result;
    }
    if (pro.connection.cancelStateId === null) return 'refused';
    await client.setState(old, pro.connection.cancelStateId);
    await settle(db, link.id, { staleExternalId: null });
    return 'sent';
  }

  if (unfinished) {
    const now = await client.appointment(old);
    if (now && now.date === place.date && now.time === place.time && now.professionalId === pro.externalId) {
      await settle(db, link.id, { ...sent, pushedChairId: now.chairId });
      return 'sent';
    }
  }
  const chairId = await chairAt(client, pro, place, ownSlot(pro, link, place.date));
  if (chairId === null) return 'taken';
  await client.moveAppointment(old, {
    professionalId: pro.externalId, chairId, date: place.date, time: place.time, minutes: place.minutes,
  });
  await settle(db, link.id, { ...sent, pushedChairId: chairId });
  return 'sent';
}

function settle(db: PrismaClient, id: string, data: Partial<PmsAppointmentLink>) {
  return db.pmsAppointmentLink.update({
    where: { id }, data: { ...data, state: 'SYNCED', attempts: 0, nextAttemptAt: null, lastError: null, checkedAt: new Date() },
  });
}

/** ¿Hay algo aquí que el programa todavía no sepa? */
export function needsPush(
  link: PmsAppointmentLink, appt: Pick<Appointment, 'status' | 'startTime' | 'professionalId'> | null, conn: { confirmStateId: number | null },
): boolean {
  if (link.staleExternalId) return true;
  if (!appt || appt.status === 'CANCELLED') return link.pushedStatus !== 'CANCELLED';
  if (link.pushedStatus === 'CANCELLED' || !link.externalId) return true;
  if (+appt.startTime !== +(link.pushedStart ?? 0) || appt.professionalId !== link.pushedProfessionalId) return true;
  return appt.status === 'CONFIRMED' && link.pushedStatus !== 'CONFIRMED' && conn.confirmStateId !== null;
}
