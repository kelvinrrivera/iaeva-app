import { prisma } from '@/lib/db';
import { getOptimizedSlots } from '@/lib/whatsapp/slot-optimizer';
import { toZonedIso, zonedTimeToInstant } from '@/lib/time/zoned';
import { apiHandler, invalid } from '@/lib/public-api/http';
import { resolveRef } from '@/lib/public-api/appointments';

/**
 * GET /v1/availability?service_id=…&date=YYYY-MM-DD[&professional_id=…][&days=1..7]
 *
 * Los mismos huecos que ofrece el asistente de WhatsApp, en orden cronológico.
 */
export const GET = apiHandler('read', async ({ req, ctx }) => {
  const url = new URL(req.url);
  const tz = ctx.shop.timezone;
  const serviceId = await resolveRef(ctx, 'service', url.searchParams.get('service_id'), 'service_id');

  const date = url.searchParams.get('date') ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    throw invalid('«date» debe tener el formato YYYY-MM-DD (fecha local de la clínica).', { field: 'date' });
  }
  const days = Number(url.searchParams.get('days') ?? '1');
  if (!Number.isInteger(days) || days < 1 || days > 7) throw invalid('«days» debe estar entre 1 y 7.', { field: 'days' });

  const proParam = url.searchParams.get('professional_id');
  const proRows = await prisma.professional.findMany({
    where: {
      shopId: ctx.shop.id,
      ...(proParam ? { id: await resolveRef(ctx, 'professional', proParam, 'professional_id') } : {}),
    },
    select: { id: true, externalId: true },
  });
  const professionals = proRows.map((p) => p.id);
  const extOf = new Map(proRows.map((p) => [p.id, p.externalId]));

  const service = await prisma.service.findFirst({ where: { id: serviceId, shopId: ctx.shop.id }, select: { duration: true } });
  const duration = service?.duration ?? 0;

  const slots: { start: string; end: string; professional_id: string; professional_external_id: string | null; _t: number }[] = [];
  for (let i = 0; i < days; i++) {
    const day = new Date(Date.parse(`${date}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
    for (const proId of professionals) {
      for (const hhmm of await getOptimizedSlots(ctx.shop.id, proId, day, serviceId)) {
        const [h, m] = hhmm.split(':').map(Number);
        const start = zonedTimeToInstant(day, h * 60 + m, tz);
        const end = new Date(start.getTime() + duration * 60_000);
        slots.push({ start: toZonedIso(start, tz), end: toZonedIso(end, tz), professional_id: proId, professional_external_id: extOf.get(proId) ?? null, _t: start.getTime() });
      }
    }
  }
  slots.sort((a, b) => a._t - b._t || a.professional_id.localeCompare(b.professional_id));
  return {
    object: 'availability',
    service_id: serviceId,
    timezone: tz,
    data: slots.map(({ _t, ...s }) => { void _t; return s; }),
  };
});
