/**
 * Motor de llenado de huecos.
 *
 * Cuando se libera un hueco —cancelación, reprogramación, cita borrada o un adelanto que
 * deja libre la hora antigua— se abre un `SlotRelease` y el motor lo ofrece, de una en
 * una, a quien puede ocuparlo (ver `policy.ts` para el orden). Si la persona no responde
 * a tiempo o dice que no, el siguiente ciclo lo ofrece a la siguiente.
 *
 * ## La cascada
 *
 * Aceptar un adelanto mueve la cita del paciente al hueco y deja libre su hora antigua,
 * que se abre como un nuevo `SlotRelease` (eslabón + 1). La agenda se compacta hacia
 * delante: los huecos cercanos —los que más cuesta vender— se llenan con pacientes que ya
 * tenían cita, y los que quedan libres están lejos, con tiempo para que entren reservas
 * nuevas. Se corta a los `MAX_CHAIN` eslabones.
 *
 * ## Garantías
 *
 * - Nunca bloquea a quien cancela: todo es «intentar aprovechar el hueco». Un fallo deja
 *   el hueco sin ofrecer, que es el estado de antes.
 * - Mover una cita pasa por las mismas comprobaciones que el resto de la agenda: horario,
 *   bloqueos y la restricción de solapes de la base.
 * - Una oferta viva por hueco (índice parcial en la base) y una conversación cada vez por
 *   paciente.
 * - Respeta el interruptor de emergencia `slot_offers` y las horas de silencio de la
 *   clínica: un aviso de hueco puede esperar a la mañana.
 */

import type { PrismaClient } from '@prisma/client';
import { pmsSlotFree, pushAppointmentChange } from '@/lib/pms/push';
import { hasBlockingOverlap, isWithinBusinessHours } from '@/lib/booking/service';
import { isSlotOverlapError } from '@/lib/booking/errors';
import { acceptOffer } from '@/lib/waitlist/offers';
import { isEligible, parseWindows, type WaitlistCandidate } from '@/lib/waitlist/eligibility';
import { checkKillSwitch } from '@/lib/monitoring/kill-switch';
import { isWithinQuietHours } from '@/lib/whatsapp/quiet-hours';
import { evaluateMarket } from '@/lib/compliance/gate';
import { loadMarketRegistry } from '@/lib/compliance/registry';
import { recordOutcome } from '@/lib/outcomes/events';
import { OFFICIAL_MESSAGE_COST_MINOR } from '@/lib/outcomes/costs';
import { pushAppointmentToCalendar } from '@/lib/integrations/google-calendar';
import { isTooLate, isWeakYes, offerTtlMinutes, parseOfferPayload, parseOfferReply, rankAdvanceCandidates, type AdvanceCandidate } from './policy';
import { fmtDay, fmtTime, replyToPatient, sendOffer, type ShopClock } from './messages';

export const MAX_CHAIN = 8;
/** Intentos de envío por ciclo antes de esperar al siguiente (números sin WhatsApp, etc.). */
const MAX_SEND_ATTEMPTS = 3;

type Db = PrismaClient;

export interface ReleaseInput {
  shopId: string;
  professionalId: string;
  serviceId: string;
  locationId?: string | null;
  startTime: Date;
  endTime: Date;
  reason: 'cancellation' | 'reschedule' | 'advance' | 'deletion';
  sourceAppointmentId?: string | null;
  chainDepth?: number;
}

interface ShopRules extends ShopClock {
  id: string;
  name: string;
  enabled: boolean;
  ttlMinutes: number;
  minNoticeMinutes: number;
  minGainMinutes: number;
  reminderConfig: unknown;
}

async function loadRules(db: Db, shopId: string): Promise<ShopRules | null> {
  const s = await db.shop.findUnique({
    where: { id: shopId },
    select: {
      id: true, name: true, timezone: true, country: true, gapFillEnabled: true, gapFillOfferTtlMinutes: true,
      gapFillMinNoticeMinutes: true, gapFillMinGainMinutes: true, reminderConfig: true,
    },
  });
  if (!s) return null;
  return {
    id: s.id, name: s.name, timeZone: s.timezone, country: s.country, enabled: s.gapFillEnabled,
    ttlMinutes: s.gapFillOfferTtlMinutes, minNoticeMinutes: s.gapFillMinNoticeMinutes,
    minGainMinutes: s.gapFillMinGainMinutes, reminderConfig: s.reminderConfig,
  };
}

function isUniqueViolation(e: unknown): boolean {
  const x = e as { code?: string; message?: string } | null;
  return !!x && (x.code === 'P2002' || x.code === '23505' || /unique constraint/i.test(x.message ?? ''));
}

/** ¿Cabe una cita de `minutes` en ese hueco del profesional? Mismas reglas que reservar. */
export async function fitsAt(
  db: Db,
  args: { shopId: string; professionalId: string; startsAt: Date; minutes: number; ignoreAppointmentId?: string },
): Promise<boolean> {
  const endsAt = new Date(args.startsAt.getTime() + args.minutes * 60_000);
  const [inHours, blocked, clash] = await Promise.all([
    isWithinBusinessHours(db, { shopId: args.shopId, professionalId: args.professionalId, startsAt: args.startsAt, endsAt }),
    hasBlockingOverlap(db, { shopId: args.shopId, professionalId: args.professionalId, startsAt: args.startsAt, endsAt }),
    db.appointment.findFirst({
      where: {
        shopId: args.shopId,
        professionalId: args.professionalId,
        status: { notIn: ['CANCELLED'] },
        startTime: { lt: endsAt },
        endTime: { gt: args.startsAt },
        ...(args.ignoreAppointmentId ? { NOT: { id: args.ignoreAppointmentId } } : {}),
      },
      select: { id: true },
    }),
  ]);
  return inHours && !blocked && !clash;
}

// ── Abrir un hueco ─────────────────────────────────────────────────────────

/**
 * Abre un hueco liberado y lo ofrece a la primera persona que encaje. Nunca lanza.
 */
export async function releaseSlot(db: Db, input: ReleaseInput, now = new Date()): Promise<{ outcome: string; releaseId?: string }> {
  try {
    const rules = await loadRules(db, input.shopId);
    if (!rules) return { outcome: 'no_shop' };
    if (!rules.enabled) return { outcome: 'disabled' };
    if ((input.chainDepth ?? 0) > MAX_CHAIN) return { outcome: 'chain_limit' };
    if (isTooLate(input.startTime, now, rules.minNoticeMinutes)) return { outcome: 'too_late' };

    let releaseId: string;
    try {
      const r = await db.slotRelease.create({
        data: {
          shopId: input.shopId,
          professionalId: input.professionalId,
          serviceId: input.serviceId,
          locationId: input.locationId ?? null,
          startTime: input.startTime,
          endTime: input.endTime,
          reason: input.reason,
          sourceAppointmentId: input.sourceAppointmentId ?? null,
          chainDepth: input.chainDepth ?? 0,
        },
        select: { id: true },
      });
      releaseId = r.id;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      // Ya hay un intento abierto para ese hueco: se sigue con él.
      const open = await db.slotRelease.findFirst({
        where: { shopId: input.shopId, professionalId: input.professionalId, startTime: input.startTime, status: 'open' },
        select: { id: true },
      });
      if (!open) return { outcome: 'race' };
      releaseId = open.id;
    }

    const outcome = await advanceRelease(db, releaseId, now);
    return { outcome, releaseId };
  } catch (e) {
    console.error('[gapfill] releaseSlot', e instanceof Error ? e.message : e);
    return { outcome: 'error' };
  }
}

async function closeRelease(
  db: Db,
  id: string,
  status: 'filled' | 'exhausted' | 'expired' | 'cancelled',
  extra: { filledVia?: string; filledAppointmentId?: string; valueMinor?: number | null } = {},
  now = new Date(),
) {
  await db.slotRelease.updateMany({
    where: { id, status: 'open' },
    data: { status, closedAt: now, ...extra },
  });
}

// ── Ofrecer a la siguiente persona ───────────────────────────────────────────

interface Pick {
  kind: 'advance' | 'waitlist';
  clientId: string;
  phone: string;
  name: string;
  serviceId: string;
  serviceName: string;
  occupiedMinutes: number;
  waitlistEntryId?: string;
  sourceAppointmentId?: string;
  currentStart?: Date;
}

/**
 * Da el siguiente paso con un hueco abierto: lo cierra si ya no tiene sentido, espera si
 * hay una oferta viva, o lo ofrece a la siguiente persona. Idempotente: lo llama el cron
 * cada pocos minutos y también cada respuesta del paciente.
 */
export async function advanceRelease(db: Db, releaseId: string, now = new Date()): Promise<string> {
  const release = await db.slotRelease.findUnique({ where: { id: releaseId } });
  if (!release || release.status !== 'open') return 'closed';
  const rules = await loadRules(db, release.shopId);
  if (!rules || !rules.enabled) {
    await closeRelease(db, release.id, 'cancelled', {}, now);
    return 'disabled';
  }

  // ¿Lo ocupó alguien por otra vía (recepción, web, el propio asistente)?
  const taken = await db.appointment.findFirst({
    where: {
      shopId: release.shopId, professionalId: release.professionalId, status: { notIn: ['CANCELLED'] },
      startTime: { lt: release.endTime }, endTime: { gt: release.startTime },
    },
    select: { id: true, service: { select: { priceMinor: true } } },
  });
  if (taken) {
    await db.slotOffer.updateMany({
      where: { shopId: release.shopId, releaseId: release.id, status: 'offered' },
      data: { status: 'cancelled', cancelReason: 'slot_filled', revision: { increment: 1 } },
    });
    await closeRelease(db, release.id, 'filled', { filledVia: 'other', filledAppointmentId: taken.id, valueMinor: taken.service.priceMinor }, now);
    return 'filled_other';
  }

  if (isTooLate(release.startTime, now, rules.minNoticeMinutes)) {
    await db.slotOffer.updateMany({
      where: { shopId: release.shopId, releaseId: release.id, status: 'offered' },
      data: { status: 'expired', revision: { increment: 1 } },
    });
    await closeRelease(db, release.id, 'expired', {}, now);
    return 'expired';
  }

  const live = await db.slotOffer.findFirst({
    where: { shopId: release.shopId, releaseId: release.id, status: { in: ['offered', 'claiming'] }, expiresAt: { gt: now } },
    select: { id: true },
  });
  if (live) return 'waiting';

  const kill = await checkKillSwitch(db, 'slot_offers', { shopId: release.shopId, market: rules.country });
  if (!kill.allowed) return 'paused';
  // Mercado cerrado = no sale ningún mensaje proactivo. Sin país no se puede evaluar,
  // y no evaluar no es sinónimo de permitir.
  if (!rules.country) return 'market_closed';
  const market = evaluateMarket(
    { market: rules.country, feature: 'whatsapp', locale: 'es', provider: 'meta' },
    now,
    loadMarketRegistry(),
  );
  if (!market.allowed) return 'market_closed';
  if (isWithinQuietHours(now, rules.reminderConfig as never, rules.timeZone, 'regular').quiet) return 'quiet';

  const previous = await db.slotOffer.findMany({
    where: { shopId: release.shopId, releaseId: release.id },
    select: { waitlistEntryId: true, sourceAppointmentId: true },
  });
  const triedEntries = new Set(previous.map((p) => p.waitlistEntryId).filter((x): x is string => !!x));
  const triedAppointments = new Set(previous.map((p) => p.sourceAppointmentId).filter((x): x is string => !!x));
  const busyClients = new Set((await db.slotOffer.findMany({
    where: { shopId: release.shopId, status: 'offered', expiresAt: { gt: now } },
    select: { clientId: true },
  })).map((o) => o.clientId));

  for (let attempt = 0; attempt < MAX_SEND_ATTEMPTS; attempt++) {
    const pick = await nextCandidate(db, release, rules, now, triedEntries, triedAppointments, busyClients);
    if (!pick) {
      await closeRelease(db, release.id, 'exhausted', {}, now);
      return 'exhausted';
    }
    if (pick.waitlistEntryId) triedEntries.add(pick.waitlistEntryId);
    if (pick.sourceAppointmentId) triedAppointments.add(pick.sourceAppointmentId);

    const ttl = offerTtlMinutes(release.startTime, now, { ttlMinutes: rules.ttlMinutes, minNoticeMinutes: rules.minNoticeMinutes });
    const target = pick.waitlistEntryId ?? pick.sourceAppointmentId!;
    let offerId: string;
    try {
      const offer = await db.slotOffer.create({
        data: {
          shopId: release.shopId,
          kind: pick.kind,
          waitlistEntryId: pick.waitlistEntryId ?? null,
          sourceAppointmentId: pick.sourceAppointmentId ?? null,
          releaseId: release.id,
          clientId: pick.clientId,
          professionalId: release.professionalId,
          serviceId: pick.serviceId,
          locationId: release.locationId,
          startTime: release.startTime,
          endTime: new Date(release.startTime.getTime() + pick.occupiedMinutes * 60_000),
          status: 'offered',
          expiresAt: new Date(now.getTime() + ttl * 60_000),
          idempotencyKey: `gapfill:${release.id}:${target}`,
        },
        select: { id: true },
      });
      offerId = offer.id;
    } catch (e) {
      if (isUniqueViolation(e)) return 'waiting'; // otra oferta viva para el mismo hueco
      throw e;
    }

    const sent = await sendOffer(db, {
      shopId: release.shopId,
      phone: pick.phone,
      offerId,
      clock: rules,
      now,
      text: {
        kind: pick.kind, shopName: rules.name, clientName: pick.name, serviceName: pick.serviceName,
        slotStart: release.startTime, currentStart: pick.currentStart, ttlMinutes: ttl,
      },
    });

    if (!sent.sent) {
      await db.slotOffer.updateMany({
        where: { id: offerId, status: 'offered' },
        data: { status: 'cancelled', cancelReason: 'send_failed', revision: { increment: 1 } },
      });
      continue;
    }

    await db.slotOffer.update({ where: { id: offerId }, data: { notifiedAt: now } });
    await db.slotRelease.update({ where: { id: release.id }, data: { offersSent: { increment: 1 } } });
    try {
      await recordOutcome(db, { shopId: release.shopId }, {
        kind: 'intervention', sourceType: 'slot_offer', sourceId: offerId, occurredAt: now, costMinor: OFFICIAL_MESSAGE_COST_MINOR,
      });
    } catch { /* métrica, no trabajo */ }
    return 'offered';
  }
  return 'send_failed';
}

async function nextCandidate(
  db: Db,
  release: { id: string; shopId: string; professionalId: string; locationId: string | null; startTime: Date; endTime: Date },
  rules: ShopRules,
  now: Date,
  triedEntries: Set<string>,
  triedAppointments: Set<string>,
  busyClients: Set<string>,
): Promise<Pick | null> {
  const fitCache = new Map<number, boolean>();
  const fits = async (minutes: number, ignoreAppointmentId?: string) => {
    if (ignoreAppointmentId) {
      return fitsAt(db, { shopId: release.shopId, professionalId: release.professionalId, startsAt: release.startTime, minutes, ignoreAppointmentId });
    }
    if (!fitCache.has(minutes)) {
      fitCache.set(minutes, await fitsAt(db, { shopId: release.shopId, professionalId: release.professionalId, startsAt: release.startTime, minutes }));
    }
    return fitCache.get(minutes)!;
  };

  // 1) Lista de espera, por antigüedad.
  const entries = await db.waitlistEntry.findMany({
    where: { shopId: release.shopId, status: 'active' },
    orderBy: { requestedAt: 'asc' },
    take: 100,
  });
  if (entries.length) {
    const services = new Map((await db.service.findMany({
      where: { shopId: release.shopId, id: { in: [...new Set(entries.map((e) => e.serviceId))] }, isActive: true },
      select: { id: true, name: true, duration: true, bufferTime: true },
    })).map((s) => [s.id, s]));
    const local = localParts(release.startTime, rules.timeZone);
    for (const e of entries) {
      if (triedEntries.has(e.id) || busyClients.has(e.clientId)) continue;
      const svc = services.get(e.serviceId);
      if (!svc) continue;
      const minutes = svc.duration + (svc.bufferTime ?? 0);
      const parsed = parseWindows(e.windowsJson);
      const candidate: WaitlistCandidate = {
        id: e.id, clientId: e.clientId, serviceId: e.serviceId, professionalId: e.professionalId,
        locationId: e.locationId, minNoticeHours: e.minNoticeHours, windows: parsed.ok ? parsed.windows : null,
        status: e.status, expiresAt: e.expiresAt, requestedAt: e.requestedAt,
      };
      const slot = {
        professionalId: release.professionalId, serviceId: e.serviceId, locationId: release.locationId,
        startTime: release.startTime, endTime: new Date(release.startTime.getTime() + svc.duration * 60_000),
      };
      if (!isEligible(candidate, slot, { ...local, now }).eligible) continue;
      if (!(await fits(minutes))) continue;
      const client = await db.client.findFirst({ where: { id: e.clientId, shopId: release.shopId }, select: { phoneNumber: true, name: true } });
      if (!client?.phoneNumber) continue;
      return {
        kind: 'waitlist', clientId: e.clientId, phone: client.phoneNumber, name: client.name ?? '',
        serviceId: svc.id, serviceName: svc.name, occupiedMinutes: minutes, waitlistEntryId: e.id,
      };
    }
  }

  // 2) Cola de adelanto: citas posteriores del mismo profesional que pidieron aviso.
  const minStart = new Date(release.startTime.getTime() + Math.max(0, rules.minGainMinutes) * 60_000);
  const appts = await db.appointment.findMany({
    where: {
      shopId: release.shopId,
      professionalId: release.professionalId,
      advanceOptIn: true,
      status: { in: ['SCHEDULED', 'CONFIRMED'] },
      startTime: { gte: minStart },
      clientId: { not: null },
    },
    orderBy: { startTime: 'desc' },
    take: 100,
    select: {
      id: true, clientId: true, clientWhatsApp: true, clientName: true, serviceId: true, professionalId: true,
      startTime: true, advanceOptInAt: true, service: { select: { name: true, duration: true, bufferTime: true } },
    },
  });
  const candidates: (AdvanceCandidate & { serviceName: string })[] = appts.map((a) => ({
    appointmentId: a.id, clientId: a.clientId, phone: a.clientWhatsApp, name: a.clientName, serviceId: a.serviceId,
    professionalId: a.professionalId, startTime: a.startTime, advanceOptInAt: a.advanceOptInAt,
    occupiedMinutes: a.service.duration + (a.service.bufferTime ?? 0), serviceName: a.service.name,
  }));
  const ranked = rankAdvanceCandidates(candidates, release, { minGainMinutes: rules.minGainMinutes }, triedAppointments, busyClients);
  for (const c of ranked) {
    if (!(await fits(c.occupiedMinutes, c.appointmentId))) continue;
    const full = candidates.find((x) => x.appointmentId === c.appointmentId)!;
    return {
      kind: 'advance', clientId: c.clientId!, phone: c.phone, name: c.name, serviceId: c.serviceId,
      serviceName: full.serviceName, occupiedMinutes: c.occupiedMinutes, sourceAppointmentId: c.appointmentId,
      currentStart: c.startTime,
    };
  }
  return null;
}

/** Día de la semana y minutos del día en la zona de la clínica. */
function localParts(at: Date, timeZone: string): { dayOfWeek: number; minutesOfDay: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const days: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { dayOfWeek: days[get('weekday')] ?? 0, minutesOfDay: Number(get('hour')) * 60 + Number(get('minute')) };
}

// ── Respuesta del paciente ────────────────────────────────────────────────────

export type AcceptResult =
  | { ok: true; kind: 'advance' | 'waitlist'; appointmentId: string; newStart: Date; oldStart?: Date; serviceName: string }
  | { ok: false; code: 'gone' | 'not_found'; kind?: 'advance' | 'waitlist'; currentStart?: Date };

/** Acepta una oferta: mueve la cita (adelanto) o la crea (lista de espera). */
export async function acceptGapOffer(db: Db, shopId: string, offerId: string, clientId: string, now = new Date()): Promise<AcceptResult> {
  const offer = await db.slotOffer.findFirst({ where: { id: offerId, shopId, clientId } });
  if (!offer) return { ok: false, code: 'not_found' };
  const kind = offer.kind === 'advance' ? 'advance' : 'waitlist';
  const service = await db.service.findFirst({ where: { id: offer.serviceId, shopId }, select: { name: true, priceMinor: true, duration: true, bufferTime: true } });

  if (kind === 'waitlist') {
    const r = await acceptOffer(db, { shopId }, { offerId, clientId }, { now });
    if (!r.ok) return { ok: false, code: 'gone', kind };
    if (offer.releaseId) {
      await closeRelease(db, offer.releaseId, 'filled', { filledVia: 'waitlist', filledAppointmentId: r.appointmentId, valueMinor: service?.priceMinor ?? null }, now);
    }
    pushAppointmentToCalendar(r.appointmentId).catch(() => undefined);
    return { ok: true, kind, appointmentId: r.appointmentId, newStart: r.startsAt, serviceName: service?.name ?? '' };
  }

  // ── Adelanto ──
  const appt = offer.sourceAppointmentId
    ? await db.appointment.findFirst({
        where: { id: offer.sourceAppointmentId, shopId },
        select: { id: true, startTime: true, endTime: true, status: true, professionalId: true, serviceId: true, locationId: true },
      })
    : null;
  if (offer.status === 'accepted' && appt) {
    return { ok: true, kind, appointmentId: appt.id, newStart: appt.startTime, serviceName: service?.name ?? '' };
  }
  if (!appt || !service || offer.status !== 'offered' || offer.expiresAt <= now
    || !['SCHEDULED', 'CONFIRMED'].includes(appt.status) || appt.startTime <= offer.startTime) {
    return { ok: false, code: 'gone', kind, currentStart: appt?.startTime };
  }

  // Compare-and-swap: una sola aceptación pasa.
  const claimed = await db.slotOffer.updateMany({
    where: { id: offer.id, shopId, status: 'offered', revision: offer.revision },
    data: { status: 'claiming', acceptedAt: now, respondedAt: now, revision: { increment: 1 } },
  });
  if (claimed.count !== 1) return { ok: false, code: 'gone', kind, currentStart: appt.startTime };

  const newStart = offer.startTime;
  const newEnd = new Date(newStart.getTime() + (service.duration + (service.bufferTime ?? 0)) * 60_000);
  const revert = () => db.slotOffer.updateMany({
    where: { id: offer.id, status: 'claiming' },
    data: { status: 'cancelled', cancelReason: 'slot_changed', revision: { increment: 1 } },
  });

  const target = { shopId, professionalId: appt.professionalId, startsAt: newStart, minutes: service.duration + (service.bufferTime ?? 0), ignoreAppointmentId: appt.id };
  if (!(await fitsAt(db, target)) || !(await pmsSlotFree(db, target))) {
    await revert();
    return { ok: false, code: 'gone', kind, currentStart: appt.startTime };
  }
  try {
    await db.appointment.update({
      where: { id: appt.id },
      data: {
        startTime: newStart,
        endTime: newEnd,
        // La hora nueva necesita sus propios recordatorios.
        reminder24hSentAt: null, reminder6hSentAt: null, reminder2hSentAt: null, reminder1hSentAt: null,
      },
    });
  } catch (e) {
    await revert();
    if (isSlotOverlapError(e)) return { ok: false, code: 'gone', kind, currentStart: appt.startTime };
    throw e;
  }

  await db.slotOffer.update({ where: { id: offer.id }, data: { status: 'accepted', appointmentId: appt.id } });
  if (offer.releaseId) {
    await closeRelease(db, offer.releaseId, 'filled', { filledVia: 'advance', filledAppointmentId: appt.id, valueMinor: service.priceMinor }, now);
  }
  pushAppointmentToCalendar(appt.id).catch(() => undefined);
  await pushAppointmentChange(db, appt.id);

  // Cascada: la hora antigua queda libre y se ofrece al siguiente.
  const parent = offer.releaseId ? await db.slotRelease.findUnique({ where: { id: offer.releaseId }, select: { chainDepth: true } }) : null;
  await releaseSlot(db, {
    shopId, professionalId: appt.professionalId, serviceId: appt.serviceId, locationId: appt.locationId,
    startTime: appt.startTime, endTime: appt.endTime, reason: 'advance', sourceAppointmentId: appt.id,
    chainDepth: (parent?.chainDepth ?? 0) + 1,
  }, now);

  return { ok: true, kind, appointmentId: appt.id, newStart, oldStart: appt.startTime, serviceName: service.name };
}

/** Rechaza una oferta y pasa el hueco a la siguiente persona. */
export async function declineGapOffer(db: Db, shopId: string, offerId: string, clientId: string, now = new Date()) {
  const offer = await db.slotOffer.findFirst({ where: { id: offerId, shopId, clientId }, select: { id: true, releaseId: true, kind: true, sourceAppointmentId: true } });
  if (!offer) return { ok: false as const };
  const r = await db.slotOffer.updateMany({
    where: { id: offer.id, status: 'offered' },
    data: { status: 'declined', respondedAt: now, revision: { increment: 1 } },
  });
  if (r.count === 1 && offer.releaseId) await advanceRelease(db, offer.releaseId, now);
  const appt = offer.sourceAppointmentId
    ? await db.appointment.findFirst({ where: { id: offer.sourceAppointmentId, shopId }, select: { startTime: true } })
    : null;
  return { ok: true as const, kind: offer.kind, currentStart: appt?.startTime };
}

/**
 * Atiende un mensaje del paciente si es la respuesta a una oferta. Devuelve `true` si lo
 * atendió (y ya respondió); `false` si el mensaje debe seguir hacia el asistente.
 */
export async function handleOfferReply(
  db: Db,
  args: { shopId: string; phone: string; text: string; payload?: string | null },
  now = new Date(),
): Promise<boolean> {
  const fromButton = parseOfferPayload(args.payload);
  const reply = fromButton?.reply ?? parseOfferReply(args.text);
  if (!reply) return false;

  const client = await db.client.findUnique({
    where: { shopId_phoneNumber: { shopId: args.shopId, phoneNumber: args.phone } },
    select: { id: true, name: true },
  });
  if (!client) return false;

  const shop = await db.shop.findUnique({ where: { id: args.shopId }, select: { timezone: true, country: true } });
  const clock: ShopClock = { timeZone: shop?.timezone ?? 'America/Santo_Domingo', country: shop?.country ?? 'DO' };
  const name = (client.name ?? '').split(/\s+/)[0] || '';
  const hola = name ? `, ${name}` : '';

  let offer = fromButton
    ? await db.slotOffer.findFirst({ where: { id: fromButton.offerId, shopId: args.shopId, clientId: client.id } })
    : await db.slotOffer.findFirst({
        where: { shopId: args.shopId, clientId: client.id, status: 'offered', expiresAt: { gt: now } },
        orderBy: { createdAt: 'desc' },
      });

  // Texto suelto sin oferta viva: solo se atiende si hubo una oferta en las últimas 3 h
  // (un «sí» tardío). Si no, ese «sí» es para el asistente.
  if (!offer && !fromButton) {
    if (reply === 'yes' && isWeakYes(args.text)) return false;
    offer = await db.slotOffer.findFirst({
      where: { shopId: args.shopId, clientId: client.id, notifiedAt: { gt: new Date(now.getTime() - 3 * 3_600_000) } },
      orderBy: { createdAt: 'desc' },
    });
    if (!offer || offer.status === 'accepted' || offer.status === 'declined') return false;
  }
  if (!offer) {
    await replyToPatient(db, args.shopId, args.phone, 'Ese horario ya no está disponible. Si quieres otra hora, dímelo y te busco una.');
    return true;
  }

  if (reply === 'no') {
    const r = await declineGapOffer(db, args.shopId, offer.id, client.id, now);
    const keep = r.ok && r.kind === 'advance' && r.currentStart
      ? `Perfecto${hola}. Mantienes tu cita del ${fmtDay(r.currentStart, clock)} a las ${fmtTime(r.currentStart, clock)}.`
      : `De acuerdo${hola}. Te seguiremos avisando si se libera otro horario.`;
    await replyToPatient(db, args.shopId, args.phone, keep);
    return true;
  }

  const r = await acceptGapOffer(db, args.shopId, offer.id, client.id, now);
  if (r.ok) {
    const text = r.kind === 'advance'
      ? `Listo${hola}. Tu cita queda adelantada al ${fmtDay(r.newStart, clock)} a las ${fmtTime(r.newStart, clock)}. Te esperamos.`
      : `Listo${hola}. Te hemos reservado ${r.serviceName} el ${fmtDay(r.newStart, clock)} a las ${fmtTime(r.newStart, clock)}. Te esperamos.`;
    await replyToPatient(db, args.shopId, args.phone, text);
  } else {
    const keep = r.kind === 'advance' && r.currentStart
      ? ` Tu cita del ${fmtDay(r.currentStart, clock)} a las ${fmtTime(r.currentStart, clock)} sigue igual.`
      : '';
    await replyToPatient(db, args.shopId, args.phone, `Lo siento${hola}, ese horario ya se ha ocupado o ha caducado.${keep} Te avisaremos si se libera otro.`);
  }
  return true;
}

// ── Ciclo periódico ────────────────────────────────────────────────────────────

/** Caduca ofertas vencidas y da el siguiente paso con cada hueco abierto. Lo llama el cron. */
export async function runGapFillCycle(db: Db, now = new Date()) {
  const expired = await db.slotOffer.updateMany({
    where: { status: 'offered', expiresAt: { lte: now } },
    data: { status: 'expired', revision: { increment: 1 } },
  });
  const open = await db.slotRelease.findMany({
    where: { status: 'open' },
    orderBy: { startTime: 'asc' },
    take: 200,
    select: { id: true },
  });
  const outcomes: Record<string, number> = {};
  for (const r of open) {
    try {
      const o = await advanceRelease(db, r.id, now);
      outcomes[o] = (outcomes[o] ?? 0) + 1;
    } catch (e) {
      outcomes.error = (outcomes.error ?? 0) + 1;
      console.error('[gapfill] ciclo', r.id, e instanceof Error ? e.message : e);
    }
  }
  return { expiredOffers: expired.count, openReleases: open.length, outcomes };
}

/** Marca o desmarca la cita para la cola de adelanto. */
export async function setAdvanceOptIn(db: Db, shopId: string, appointmentId: string, optIn: boolean, now = new Date()) {
  const r = await db.appointment.updateMany({
    where: { id: appointmentId, shopId, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
    data: optIn ? { advanceOptIn: true, advanceOptInAt: now } : { advanceOptIn: false, advanceOptInAt: null },
  });
  return r.count === 1;
}
