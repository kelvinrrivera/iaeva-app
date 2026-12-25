/**
 * Programa de la clínica → IAEVA, cada 5 minutos.
 *
 * Todo lo que en el programa no está libre se guarda como `TimeBlock` (`source: 'pms'`), que
 * es lo que ya respetan el asistente, la reserva online y `createBooking`. Sin nombres ni
 * motivos: ni siquiera se piden.
 *
 * Además se mira si la clínica anuló, movió o confirmó allí una cita que se reservó aquí.
 *
 * Si el programa no contesta, los bloqueos anteriores se conservan: mejor ofrecer de menos
 * que dar una cita encima de otra.
 */
import type { PmsConnection, PrismaClient } from '@prisma/client';
import { isSlotOverlapError } from '@/lib/booking/errors';
import { createCase } from '@/lib/cases/service';
import { releaseSlot } from '@/lib/gapfill/engine';
import { toZonedIso, weekdayOf, zonedDate, zonedTimeToInstant } from '@/lib/time/zoned';
import { PMS_LABEL, PmsError, type PmsClient, type PmsProvider } from './client';
import { clientFor, errorKind, pickStates, PMS_BLOCK_SOURCE } from './connection';
import { freeRanges, subtract, toHHmm, toMinutes, type MinuteRange } from './grid';
import { flagConflict, isCancelled, needsPush, pmsSlotFree, pushAppointmentChange } from './push';

/** Los próximos días se leen siempre; el resto, una vez por hora. */
const NEAR_DAYS = 14;
const FAR_DAYS = 60;
const CHUNK_DAYS = 15;
const FAR_EVERY_MS = 60 * 60_000;
/** Citas que se comprueban una a una por vuelta. El límite de la API es de toda la clínica. */
const CHECKS_PER_CYCLE = 20;
const PUSHES_PER_CYCLE = 20;
const DAY_MS = 86_400_000;

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

type Conn = PmsConnection & {
  shop: { timezone: string };
  professionals: { professionalId: string; externalId: number; branchId: number; intervalMinutes: number }[];
};

/** Horario en que la clínica atiende aquí: fuera de él no hace falta bloquear. */
async function loadOpening(db: PrismaClient, conn: Conn) {
  const proIds = conn.professionals.map((p) => p.professionalId);
  const [shop, pros] = await Promise.all([
    db.shopAvailability.findMany({ where: { shopId: conn.shopId } }),
    db.availability.findMany({ where: { professionalId: { in: proIds } } }),
  ]);
  return (professionalId: string, date: string): MinuteRange | null => {
    const day = weekdayOf(date);
    const s = shop.find((h) => h.dayOfWeek === day);
    if (!s) return null;
    const p = pros.find((h) => h.professionalId === professionalId && h.dayOfWeek === day) ?? s;
    const start = Math.max(toMinutes(s.startTime), toMinutes(p.startTime));
    const end = Math.min(toMinutes(s.endTime), toMinutes(p.endTime));
    return end > start ? { start, end } : null;
  };
}

/** Lee la agenda de `from` a `to` (incluidos) y deja los bloqueos iguales que ella. */
export async function syncAgenda(db: PrismaClient, client: PmsClient, conn: Conn, from: string, to: string): Promise<number> {
  const tz = conn.shop.timezone;
  const openingOf = await loadOpening(db, conn);
  const rangeStart = zonedTimeToInstant(from, 0, tz);
  const rangeEnd = zonedTimeToInstant(addDays(to, 1), 0, tz);
  let busy = 0;

  for (const pro of conn.professionals) {
    const days = await client.agenda(pro, from, to);

    // Las citas que ya apuntamos allí no son bloqueos: aquí ya ocupan su sitio.
    const links = await db.pmsAppointmentLink.findMany({
      where: { connectionId: conn.id, externalId: { not: null }, pushedProfessionalId: pro.professionalId, pushedStart: { gte: rangeStart, lt: rangeEnd } },
      select: { appointmentId: true, pushedStart: true, pushedMinutes: true },
    });
    const active = new Set((await db.appointment.findMany({
      where: { id: { in: links.map((l) => l.appointmentId) }, status: { not: 'CANCELLED' } }, select: { id: true },
    })).map((a) => a.id));
    const ownByDay = new Map<string, MinuteRange[]>();
    for (const l of links) {
      if (!active.has(l.appointmentId)) continue;
      const local = toZonedIso(l.pushedStart!, tz);
      const start = toMinutes(local.slice(11, 16));
      ownByDay.set(local.slice(0, 10), [...(ownByDay.get(local.slice(0, 10)) ?? []), { start, end: start + (l.pushedMinutes ?? 0) }]);
    }

    const wanted = new Map<string, { startTime: Date; endTime: Date }>();
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const open = openingOf(pro.professionalId, date);
      if (!open) continue;
      const free = freeRanges(days.get(date) ?? new Map(), pro.intervalMinutes);
      for (const r of subtract(open, [...free, ...(ownByDay.get(date) ?? [])])) {
        wanted.set(`pms:${date}:${toHHmm(r.start)}`, { startTime: zonedTimeToInstant(date, r.start, tz), endTime: zonedTimeToInstant(date, r.end, tz) });
      }
    }
    busy += wanted.size;

    const current = await db.timeBlock.findMany({
      where: { source: PMS_BLOCK_SOURCE, professionalId: pro.professionalId, startTime: { gte: rangeStart, lt: rangeEnd } },
      select: { id: true, externalId: true, startTime: true, endTime: true },
    });
    const stale: string[] = [];
    const grow: { id: string; startTime: Date; endTime: Date }[] = [];
    for (const b of current) {
      const w = wanted.get(b.externalId ?? '');
      if (!w) { stale.push(b.id); continue; }
      wanted.delete(b.externalId!);
      if (+w.startTime !== +b.startTime || +w.endTime !== +b.endTime) grow.push({ id: b.id, ...w });
    }
    // Primero lo nuevo y después lo que sobra: en medio nunca queda un horario libre de más.
    if (wanted.size) {
      const name = `Ocupado (${PMS_LABEL[conn.provider as PmsProvider]})`;
      await db.timeBlock.createMany({
        data: [...wanted].map(([externalId, w]) => ({ ...w, externalId, professionalId: pro.professionalId, name, type: 'EXTERNAL', source: PMS_BLOCK_SOURCE })),
        skipDuplicates: true,
      });
    }
    for (const { id, ...data } of grow) await db.timeBlock.updateMany({ where: { id }, data });
    if (stale.length) await db.timeBlock.deleteMany({ where: { id: { in: stale } } });
  }
  return busy;
}

/** Envía lo que quedó pendiente y lo que haya cambiado aquí por una vía que no avisa. */
async function pushPending(db: PrismaClient, conn: Conn, now: Date): Promise<void> {
  const links = await db.pmsAppointmentLink.findMany({
    where: {
      connectionId: conn.id,
      OR: [
        { state: 'PENDING', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        { state: 'SYNCED', OR: [{ pushedStart: { gt: now } }, { staleExternalId: { not: null } }], AND: [{ OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] }] },
      ],
    },
    orderBy: { updatedAt: 'asc' },
  });
  const appts = new Map((await db.appointment.findMany({
    where: { shopId: conn.shopId, id: { in: links.map((l) => l.appointmentId) } },
    select: { id: true, status: true, startTime: true, professionalId: true },
  })).map((a) => [a.id, a]));
  let sent = 0;
  for (const link of links) {
    const appt = appts.get(link.appointmentId) ?? null;
    if (link.state === 'SYNCED' && !needsPush(link, appt, conn)) continue;
    // Ya pasó y nunca llegó: apuntarla ahora no sirve a nadie.
    if (!link.externalId && appt && appt.startTime < now) {
      await db.pmsAppointmentLink.delete({ where: { id: link.id } });
      continue;
    }
    if (sent++ >= PUSHES_PER_CYCLE) break;
    await pushAppointmentChange(db, link.appointmentId);
  }
}

/** Lo que la clínica haya cambiado allí en citas reservadas aquí. */
async function pullChanges(db: PrismaClient, client: PmsClient, conn: Conn, now: Date): Promise<void> {
  const where = { connectionId: conn.id, state: 'SYNCED', externalId: { not: null }, staleExternalId: null, pushedStatus: { not: 'CANCELLED' } };
  const oldestFirst = { checkedAt: { sort: 'asc', nulls: 'first' } } as const;
  const soon = new Date(+now + 2 * DAY_MS);
  const near = await db.pmsAppointmentLink.findMany({ where: { ...where, pushedStart: { gt: now, lte: soon } }, orderBy: oldestFirst, take: CHECKS_PER_CYCLE - 5 });
  const later = await db.pmsAppointmentLink.findMany({ where: { ...where, pushedStart: { gt: soon } }, orderBy: oldestFirst, take: CHECKS_PER_CYCLE - near.length });
  const tz = conn.shop.timezone;

  for (const link of [...near, ...later]) {
    const appt = await db.appointment.findFirst({ where: { id: link.appointmentId, shopId: conn.shopId } });
    // Si aquí también cambió, primero se envía lo nuestro (`pushPending`).
    if (!appt || !['SCHEDULED', 'CONFIRMED'].includes(appt.status) || needsPush(link, appt, conn)) continue;
    const remote = await client.appointment(link.externalId!);
    if (!remote) { await flagConflict(db, conn, link, 'missing'); continue; }

    const old = { shopId: conn.shopId, professionalId: appt.professionalId, serviceId: appt.serviceId, locationId: appt.locationId, startTime: appt.startTime, endTime: appt.endTime, sourceAppointmentId: appt.id };
    const offerOld = async (reason: 'cancellation' | 'reschedule') => {
      // Quizá la anularon para cerrar ese rato: solo se ofrece si allí quedó libre.
      const minutes = (+appt.endTime - +appt.startTime) / 60_000;
      if (await pmsSlotFree(db, { ...old, startsAt: appt.startTime, minutes })) await releaseSlot(db, { ...old, reason }, now);
    };
    const save = (data: object) => db.pmsAppointmentLink.update({ where: { id: link.id }, data: { ...data, checkedAt: now } });

    if (isCancelled(conn, remote)) {
      const n = await db.appointment.updateMany({ where: { id: appt.id, updatedAt: appt.updatedAt }, data: { status: 'CANCELLED', cancelledAt: now } });
      if (!n.count) continue;
      await save({ pushedStatus: 'CANCELLED' });
      await offerOld('cancellation');
      continue;
    }

    const start = zonedTimeToInstant(remote.date, toMinutes(remote.time), tz);
    const pro = conn.professionals.find((p) => p.externalId === remote.professionalId && p.branchId === remote.branchId);
    if (!pro) { await flagConflict(db, conn, link, 'professional_not_linked'); continue; }
    if (+start !== +appt.startTime || pro.professionalId !== appt.professionalId) {
      try {
        const n = await db.appointment.updateMany({
          where: { id: appt.id, updatedAt: appt.updatedAt },
          data: {
            startTime: start, endTime: new Date(+start + (+appt.endTime - +appt.startTime)), professionalId: pro.professionalId,
            reminder24hSentAt: null, reminder6hSentAt: null, reminder2hSentAt: null, reminder1hSentAt: null,
            confirmationRequestedAt: null, patientConfirmedAt: null,
          },
        });
        if (!n.count) continue;
      } catch (e) {
        if (!isSlotOverlapError(e)) throw e;
        await flagConflict(db, conn, link, 'overlap');
        continue;
      }
      await save({ pushedStart: start, pushedMinutes: remote.minutes || link.pushedMinutes, pushedChairId: remote.chairId, pushedProfessionalId: pro.professionalId });
      await offerOld('reschedule');
      continue;
    }

    if (appt.status === 'SCHEDULED' && conn.confirmStateIds.includes(remote.stateId)) {
      await db.appointment.updateMany({ where: { id: appt.id, status: 'SCHEDULED' }, data: { status: 'CONFIRMED' } });
      await save({ pushedStatus: 'CONFIRMED', pushedChairId: remote.chairId });
      continue;
    }
    await save({ pushedChairId: remote.chairId });
  }
}

/** Intervalos y estados pueden cambiar en el programa. */
async function refreshCatalog(db: PrismaClient, client: PmsClient, conn: Conn): Promise<void> {
  const [pros, states] = await Promise.all([client.professionals(), client.states()]);
  await db.pmsConnection.update({ where: { id: conn.id }, data: pickStates(states) });
  for (const p of conn.professionals) {
    const minutes = pros.find((x) => x.id === p.externalId)?.intervalMinutes;
    if (minutes && minutes !== p.intervalMinutes) {
      await db.pmsProfessional.update({ where: { professionalId: p.professionalId }, data: { intervalMinutes: minutes } });
      p.intervalMinutes = minutes;
    }
  }
}

export type PmsSyncResult = { ok: true; skipped?: boolean } | { ok: false; error: string };

export async function syncPms(db: PrismaClient, shopId: string, now = new Date()): Promise<PmsSyncResult> {
  const conn = await db.pmsConnection.findFirst({
    where: { shopId, status: 'active' }, include: { shop: { select: { timezone: true } }, professionals: true },
  });
  if (!conn) return { ok: true, skipped: true };
  try {
    const client = clientFor(conn);
    const today = zonedDate(now, conn.shop.timezone);
    await syncAgenda(db, client, conn, today, addDays(today, NEAR_DAYS - 1));
    await pushPending(db, conn, now);
    await pullChanges(db, client, conn, now);
    await db.pmsConnection.update({ where: { id: conn.id }, data: { lastSyncAt: now, lastError: null } });
    // Al final: es lo que más tarda, y si se corta lo importante ya está hecho.
    if (!conn.lastFarSyncAt || +now - +conn.lastFarSyncAt >= FAR_EVERY_MS) {
      await refreshCatalog(db, client, conn);
      for (let d = NEAR_DAYS; d < FAR_DAYS; d += CHUNK_DAYS) {
        await syncAgenda(db, client, conn, addDays(today, d), addDays(today, Math.min(d + CHUNK_DAYS, FAR_DAYS) - 1));
      }
      await db.pmsConnection.update({ where: { id: conn.id }, data: { lastFarSyncAt: now } });
    }
    return { ok: true };
  } catch (e) {
    const error = errorKind(e);
    console.error(`[pms] Sincronización fallida (${error}${e instanceof PmsError ? '' : `: ${e instanceof Error ? e.name : 'error'}`})`);
    const before = await db.pmsConnection.updateMany({ where: { id: conn.id, OR: [{ lastError: null }, { lastError: { not: error } }] }, data: { lastError: error } });
    // Un token caducado solo lo arregla la clínica, y mientras tanto su agenda aquí envejece.
    if (error === 'auth' && before.count) {
      const label = PMS_LABEL[conn.provider as PmsProvider];
      await createCase(db, { shopId, actorId: 'system:pms' }, {
        type: 'admin_question', reasonCode: 'pms_auth',
        nextAction: `${label} ya no acepta el token de IAEVA, así que las dos agendas no se están igualando. Crea uno nuevo en ${label} y pégalo en Ajustes, Integraciones.`,
      }).catch(() => undefined);
    }
    return { ok: false, error };
  }
}

/** Todas las clínicas conectadas, la que lleva más tiempo sin leerse primero. */
export async function runPmsCycle(db: PrismaClient, now = new Date(), budgetMs = 45_000) {
  const conns = await db.pmsConnection.findMany({
    where: { status: 'active' }, select: { id: true, shopId: true }, orderBy: { lastSyncAt: { sort: 'asc', nulls: 'first' } },
  });
  const startedAt = Date.now();
  const result = { shops: conns.length, synced: 0, errors: 0, deferred: 0 };
  for (const [i, c] of conns.entries()) {
    if (Date.now() - startedAt > budgetMs) { result.deferred = conns.length - i; break; }
    const r = await syncPms(db, c.shopId, now);
    if (r.ok) result.synced++; else result.errors++;
  }
  return result;
}
