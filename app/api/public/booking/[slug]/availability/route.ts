import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { checkRateLimit, extractIP, rateLimitResponse } from '@/lib/rate-limit';
import { loadPublicShop } from '@/lib/public-booking/shop';
import { loadRangeAvailability } from '@/lib/public-booking/availability';

/**
 * GET /api/public/booking/<slug>/availability?serviceId=…&from=YYYY-MM-DD&days=1..42[&professionalId=…]
 *
 * Huecos libres por día, en hora de la clínica. Sin `professionalId`, la unión de todos.
 * Pública: no expone a qué profesional corresponde cada hueco ni nada de la agenda.
 */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const limit = await checkRateLimit(extractIP(req), 'bookingRead');
  if (!limit.success) return rateLimitResponse();

  const { slug } = await params;
  const shop = await loadPublicShop(db, slug);
  if (!shop) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const url = new URL(req.url);
  const serviceId = url.searchParams.get('serviceId') ?? '';
  if (!shop.services.some((s) => s.id === serviceId)) {
    return NextResponse.json({ error: 'service_not_found' }, { status: 404 });
  }
  const professionalId = url.searchParams.get('professionalId') || null;
  if (professionalId && !shop.professionals.some((p) => p.id === professionalId)) {
    return NextResponse.json({ error: 'professional_not_found' }, { status: 404 });
  }
  const from = url.searchParams.get('from') ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || Number.isNaN(Date.parse(`${from}T00:00:00Z`))) {
    return NextResponse.json({ error: 'invalid_from' }, { status: 422 });
  }
  const days = Number(url.searchParams.get('days') ?? '42');
  if (!Number.isInteger(days) || days < 1 || days > 42) {
    return NextResponse.json({ error: 'invalid_days' }, { status: 422 });
  }

  const byDay = await loadRangeAvailability(db, {
    shopId: shop.id,
    timeZone: shop.timeZone,
    serviceId,
    professionalIds: professionalId ? [professionalId] : shop.professionals.map((p) => p.id),
    from,
    days,
    now: new Date(),
    minNoticeMinutes: shop.minNoticeMinutes,
    horizonDays: shop.horizonDays,
  });

  const out: Record<string, string[]> = {};
  for (const [date, options] of Object.entries(byDay)) out[date] = options.map((o) => o.time);

  return NextResponse.json(
    { timeZone: shop.timeZone, days: out },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
