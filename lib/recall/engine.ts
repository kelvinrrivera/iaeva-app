/**
 * Revisiones periódicas: avisar al paciente cuando le toca volver.
 *
 * Cada servicio puede tener `recallDays` (limpieza dental: 180; revisión de ortodoncia:
 * 30…). Cuando una cita de ese servicio se atendió hace `recallDays` días y el paciente no
 * tiene ninguna cita futura, IAEVA le escribe una vez para proponerle volver. Si responde,
 * el asistente agenda como siempre, empezando por los tramos difíciles de llenar.
 *
 * Es comunicación comercial: solo con permiso de marketing del paciente (el que da en la
 * página de reservas o el que registra la clínica), con el mercado abierto, fuera de las
 * horas de silencio y una sola vez por cita.
 */

import type { PrismaClient } from '@prisma/client';
import { canContact } from '@/lib/privacy/consent';
import { checkKillSwitch } from '@/lib/monitoring/kill-switch';
import { evaluateMarket } from '@/lib/compliance/gate';
import { loadMarketRegistry } from '@/lib/compliance/registry';
import { isWithinQuietHours } from '@/lib/whatsapp/quiet-hours';
import { sendTemplateByPurpose, sanitizeUserText } from '@/lib/whatsapp/sender';
import { rememberForAgent } from '@/lib/whatsapp/agent/memory';
import { recordOutcome } from '@/lib/outcomes/events';
import { OFFICIAL_MESSAGE_COST_MINOR } from '@/lib/outcomes/costs';

/** Margen tras la fecha en que toca: si el cron se salta un día, no se pierde el aviso. */
export const GRACE_DAYS = 14;
/** Hora local en que se envían: media mañana, ni a primera hora ni a la hora de comer. */
export const SEND_HOURS = [10, 11, 12];

const firstName = (name: string) => sanitizeUserText(name, 60).split(/\s+/)[0] || 'qué tal';

/** «6 meses», «3 semanas», «45 días»: cómo se dice el intervalo al paciente. Pura. */
export function intervalLabel(days: number): string {
  if (days >= 330 && days <= 400) return 'un año';
  if (days >= 28 && days % 30 <= 5) {
    const m = Math.round(days / 30);
    return m === 1 ? 'un mes' : `${m} meses`;
  }
  if (days % 7 === 0) {
    const w = days / 7;
    return w === 1 ? 'una semana' : `${w} semanas`;
  }
  return `${days} días`;
}

/** ¿Toca avisar? Pura: atendida hace `recallDays` días o más, dentro del margen. */
export function isDue(attendedAt: Date, recallDays: number, now: Date): boolean {
  const due = attendedAt.getTime() + recallDays * 86_400_000;
  return now.getTime() >= due && now.getTime() < due + GRACE_DAYS * 86_400_000;
}

function localHour(now: Date, timeZone: string): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now)) % 24;
}

export async function runRecallCycle(db: PrismaClient, now = new Date()) {
  const registry = loadMarketRegistry();
  const services = await db.service.findMany({
    where: { recallDays: { not: null, gt: 0 }, isActive: true },
    select: { id: true, name: true, recallDays: true, shopId: true, shop: { select: { id: true, name: true, timezone: true, country: true, reminderConfig: true } } },
  });

  const stats = { candidates: 0, sent: 0, skipped: 0, errors: 0 };
  for (const svc of services) {
    const shop = svc.shop;
    const tz = shop.timezone ?? 'America/Santo_Domingo';
    if (!SEND_HOURS.includes(localHour(now, tz))) continue;
    if (isWithinQuietHours(now, shop.reminderConfig as never, tz, 'regular').quiet) continue;
    if (!shop.country) continue;
    if (!evaluateMarket({ market: shop.country, feature: 'whatsapp', locale: 'es', provider: 'meta' }, now, registry).allowed) continue;
    if (!(await checkKillSwitch(db, 'marketing', { shopId: shop.id, market: shop.country })).allowed) continue;

    const days = svc.recallDays!;
    const windowStart = new Date(now.getTime() - (days + GRACE_DAYS) * 86_400_000);
    const windowEnd = new Date(now.getTime() - days * 86_400_000);
    const done = await db.appointment.findMany({
      where: {
        shopId: shop.id, serviceId: svc.id, status: 'COMPLETED', recallSentAt: null,
        clientId: { not: null }, startTime: { gte: windowStart, lt: windowEnd },
      },
      orderBy: { startTime: 'desc' },
      take: 100,
      select: { id: true, clientId: true, clientName: true, clientWhatsApp: true, startTime: true },
    });

    for (const a of done) {
      stats.candidates++;
      if (!isDue(a.startTime, days, now)) { stats.skipped++; continue; }
      // Ya tiene cita, o volvió después por este mismo servicio: no hace falta avisar.
      const later = await db.appointment.count({
        where: {
          shopId: shop.id, clientId: a.clientId,
          OR: [
            { startTime: { gt: now }, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
            { serviceId: svc.id, startTime: { gt: a.startTime }, status: { in: ['COMPLETED', 'SCHEDULED', 'CONFIRMED'] } },
          ],
        },
      });
      if (later > 0) {
        await db.appointment.update({ where: { id: a.id }, data: { recallSentAt: now } });
        stats.skipped++;
        continue;
      }
      const consent = await canContact(db, { shopId: shop.id }, a.clientId!, 'marketing', 'whatsapp');
      if (!consent.allowed) { stats.skipped++; continue; }

      // Se marca antes de enviar: un aviso perdido es mejor que uno repetido.
      const claimed = await db.appointment.updateMany({ where: { id: a.id, recallSentAt: null }, data: { recallSentAt: now } });
      if (claimed.count !== 1) continue;

      const name = firstName(a.clientName);
      const interval = intervalLabel(days);
      const body = `Hola, ${name}. Han pasado ${interval} desde tu última visita de ${svc.name} en ${shop.name} y ya te toca la siguiente. ¿Te busco un horario? Respóndeme con el día que te venga mejor.`;
      try {
        const r = await sendTemplateByPurpose({
          shopId: shop.id, to: a.clientWhatsApp, purpose: 'recall_due',
          variables: { '1': name, '2': interval, '3': sanitizeUserText(svc.name, 60) },
          fallbackText: body,
          strictTemplate: true,
        });
        if (!r.success) {
          // Sin plantilla aprobada o fallo de envío: se libera para otro día.
          await db.appointment.update({ where: { id: a.id }, data: { recallSentAt: null } });
          stats.errors++;
          continue;
        }
        await rememberForAgent(db, shop.id, a.clientWhatsApp, body);
        await recordOutcome(db, { shopId: shop.id }, {
          kind: 'intervention', sourceType: 'recall', sourceId: a.id, occurredAt: now, costMinor: OFFICIAL_MESSAGE_COST_MINOR,
        }).catch(() => null);
        stats.sent++;
      } catch {
        await db.appointment.update({ where: { id: a.id }, data: { recallSentAt: null } }).catch(() => null);
        stats.errors++;
      }
    }
  }
  return stats;
}
