/**
 * Slot optimizer.
 *
 * Returns available slot times (HH:mm) for a given (professional, date, service),
 * sorted by score so the best ones for the BUSINESS appear first.
 *
 * Considers:
 *  - Shop hours + professional availability (intersection of both windows)
 *  - Existing appointments + time blocks (vacations, breaks)
 *  - Service duration + buffer
 *
 * Scoring (higher score = surfaced first):
 *  - Base: 50
 *  - Tramo difícil de llenar: +0..20 según el perfil de demanda de la clínica
 *    (lib/gapfill/demand.ts). Las horas que se llenan solas no necesitan empuje; las
 *    flojas se ofrecen primero para que la agenda no quede con huecos. Sin historial,
 *    +10 a las horas fuera de la franja típica (9–11 y 14–17).
 *  - "Pegado-después" — slot starts right after an existing booking (gap ≤ 60min):
 *    +30 scaled down to 0 as the gap grows. Encourages back-to-back work.
 *  - "Pegado-antes" — slot ends right before the next booking (gap ≤ 60min): same scale.
 *  - "Orphan gap" PENALTY — if accepting this slot would leave a 5-45min hole
 *    against the next/previous occupied block or against open/close, -40.
 *    These tiny gaps almost never sell and waste the day.
 *  - Edge bonus — first slot of the day or last slot before closing: +15.
 */

import { areIntervalsOverlapping, addMinutes, isBefore } from 'date-fns';
import { db } from '@/lib/database';
import { zonedTimeToInstant, weekdayOf } from '@/lib/time/zoned';
import { slotStepMinutes } from '@/lib/public-booking/online';
import { offerStep } from '@/lib/pms/grid';
import { hardToFillBonus, loadDemandProfile } from '@/lib/gapfill/demand';

/** «09:30» a partir de minutos desde medianoche. */
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

export async function getOptimizedSlots(
  shopId: string,
  professionalId: string,
  dateStr: string,
  serviceId?: string,
): Promise<string[]> {
  try {
    if (!serviceId) return [];

    // Todo en la hora de la clínica (DEF tz): el servidor corre en UTC, y comparar «09:00»
    // del servidor con citas guardadas como instantes ofrecía horas ya ocupadas.
    const dayOfWeek = weekdayOf(dateStr);

    const [service, availability, shopHours, shopTz, pms] = await Promise.all([
      db.service.findFirst({ where: { id: serviceId, shopId } }),
      db.availability.findFirst({ where: { professionalId, dayOfWeek } }),
      db.shopAvailability.findFirst({ where: { shopId, dayOfWeek } }),
      db.shop.findUnique({ where: { id: shopId }, select: { timezone: true, bookingSlug: true } }),
      db.pmsProfessional.findFirst({ where: { professionalId, connection: { status: 'active' } }, select: { intervalMinutes: true } }),
    ]);
    const tz = shopTz?.timezone || 'America/Santo_Domingo';
    const at = (min: number) => zonedTimeToInstant(dateStr, min, tz);

    if (!service || !shopHours) return [];
    // If the professional has no per-day Availability configured, fall back to
    // the shop hours. Without this, fresh shops that only set ShopAvailability
    // would never return slots.
    const effectiveAvailability = availability ?? {
      startTime: shopHours.startTime,
      endTime: shopHours.endTime,
    };

    const dayStart = at(0);
    const dayEnd = at(24 * 60);

    const [appointments, timeBlocks, demand] = await Promise.all([
      db.appointment.findMany({
        // Solapes con el día, no solo citas que empiezan en él.
        where: { professionalId, startTime: { lt: dayEnd }, endTime: { gt: dayStart }, status: { notIn: ['CANCELLED'] } },
      }),
      db.timeBlock.findMany({
        where: { professionalId, startTime: { lt: dayEnd }, endTime: { gt: dayStart } },
      }),
      loadDemandProfile(db as never, shopId, tz),
    ]);

    const occupiedBlocks = [
      ...appointments.map(a => ({ start: new Date(a.startTime), end: new Date(a.endTime) })),
      ...timeBlocks.map(b => ({ start: new Date(b.startTime), end: new Date(b.endTime) })),
    ];

    const [sH, sM] = shopHours.startTime.split(':').map(Number);
    const [eH, eM] = shopHours.endTime.split(':').map(Number);
    const [aH, aM] = effectiveAvailability.startTime.split(':').map(Number);
    const [bH, bM] = effectiveAvailability.endTime.split(':').map(Number);

    const effectiveStartMin = Math.max(sH * 60 + sM, aH * 60 + aM);
    const effectiveEndMin = Math.min(eH * 60 + eM, bH * 60 + bM);
    const totalDuration = service.duration + (service.bufferTime ?? 0);
    const now = new Date();

    // Day open/close as Date objects so we can compute edge bonuses + orphan gaps
    const dayOpen = at(effectiveStartMin);
    const dayClose = at(effectiveEndMin);

    // Con el programa de la clínica conectado, solo las horas que caen en una de sus casillas.
    const step = pms ? offerStep(pms.intervalMinutes) : slotStepMinutes(shopTz?.bookingSlug);
    const scored: { time: string; score: number }[] = [];

    for (let min = effectiveStartMin; min + totalDuration <= effectiveEndMin; min += step) {
      const slotStart = at(min);
      const slotEnd = addMinutes(slotStart, totalDuration);

      if (!isBefore(now, slotStart)) continue;

      const hasConflict = occupiedBlocks.some(b =>
        areIntervalsOverlapping({ start: slotStart, end: slotEnd }, b),
      );
      if (hasConflict) continue;

      let score = 50;
      score += hardToFillBonus(demand, dayOfWeek, Math.floor(min / 60));

      // Find immediate neighbors (closest occupied block before and after this slot)
      const prevBlock = occupiedBlocks
        .filter(b => b.end <= slotStart)
        .sort((a, b) => b.end.getTime() - a.end.getTime())[0];
      const nextBlock = occupiedBlocks
        .filter(b => b.start >= slotEnd)
        .sort((a, b) => a.start.getTime() - b.start.getTime())[0];

      // Pegado-después: slot starts right after a previous booking
      if (prevBlock) {
        const gapBefore = (slotStart.getTime() - prevBlock.end.getTime()) / 60000;
        if (gapBefore >= 0 && gapBefore <= 60) score += Math.max(0, 30 - gapBefore / 2);
      }

      // Pegado-antes: slot ends right before the next booking
      if (nextBlock) {
        const gapAfter = (nextBlock.start.getTime() - slotEnd.getTime()) / 60000;
        if (gapAfter >= 0 && gapAfter <= 60) score += Math.max(0, 30 - gapAfter / 2);
      }

      // Orphan gap penalty — applied to the gap left ON EITHER SIDE of this slot
      // against the neighbor block OR against open/close. 5-45min holes are
      // the hardest to sell, so we actively avoid creating them.
      const leftNeighborEnd = prevBlock ? prevBlock.end : dayOpen;
      const rightNeighborStart = nextBlock ? nextBlock.start : dayClose;
      const leftGap = (slotStart.getTime() - leftNeighborEnd.getTime()) / 60000;
      const rightGap = (rightNeighborStart.getTime() - slotEnd.getTime()) / 60000;
      if (leftGap >= 5 && leftGap <= 45) score -= 40;
      if (rightGap >= 5 && rightGap <= 45) score -= 40;

      // Edge bonus — first slot at opening or last slot before closing
      const isFirst = slotStart.getTime() === dayOpen.getTime();
      const isLast = slotEnd.getTime() === dayClose.getTime();
      if (isFirst || isLast) score += 15;

      scored.push({ time: hhmm(min), score });
    }

    return scored.sort((a, b) => b.score - a.score).map(s => s.time);
  } catch (err) {
    console.error('[getOptimizedSlots]', err);
    return [];
  }
}
