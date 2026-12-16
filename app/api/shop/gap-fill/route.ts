/**
 * Llenado de huecos: ajustes y actividad de la clínica.
 *
 *   GET /api/shop/gap-fill   — resumen de 30 días, horarios abiertos y ajustes
 *   PUT /api/shop/gap-fill   — cambia los ajustes (solo administradores)
 */

import { NextResponse, type NextRequest } from 'next/server';
import type { Role } from '@prisma/client';
import { db } from '@/lib/database';
import { withAuthAndRole, type AuthenticatedUser } from '@/lib/auth-middleware';

const ADMINS: Role[] = ['ORG_ADMIN', 'SUPER_ADMIN'];
const READERS: Role[] = ['ORG_ADMIN', 'SUPER_ADMIN', 'TEAM_LEADER'];

const LIMITS = {
  offerTtlMinutes: [10, 120],
  minNoticeMinutes: [30, 1440],
  minGainMinutes: [60, 20160],
} as const;

async function load(shopId: string) {
  const now = new Date();
  const since = new Date(now.getTime() - 30 * 86_400_000);

  const [shop, released, openReleases, recent, advanceQueue, waitlist] = await Promise.all([
    db.shop.findUnique({
      where: { id: shopId },
      select: {
        gapFillEnabled: true, gapFillOfferTtlMinutes: true, gapFillMinNoticeMinutes: true,
        gapFillMinGainMinutes: true, timezone: true, country: true, currency: true,
      },
    }),
    db.slotRelease.findMany({
      where: { shopId, createdAt: { gte: since } },
      select: { status: true, filledVia: true, valueMinor: true, chainDepth: true },
    }),
    db.slotRelease.findMany({
      where: { shopId, status: 'open' },
      orderBy: { startTime: 'asc' },
      take: 20,
      select: { id: true, professionalId: true, serviceId: true, startTime: true, endTime: true, offersSent: true, reason: true, chainDepth: true },
    }),
    db.slotRelease.findMany({
      where: { shopId, status: { not: 'open' } },
      orderBy: { closedAt: 'desc' },
      take: 12,
      select: { id: true, professionalId: true, serviceId: true, startTime: true, status: true, filledVia: true, offersSent: true, reason: true, chainDepth: true, closedAt: true },
    }),
    db.appointment.count({
      where: { shopId, advanceOptIn: true, status: { in: ['SCHEDULED', 'CONFIRMED'] }, startTime: { gt: now } },
    }),
    db.waitlistEntry.count({ where: { shopId, status: 'active' } }),
  ]);
  if (!shop) return null;

  // Nombres de profesionales y servicios en una sola consulta por tabla.
  const proIds = [...new Set([...openReleases, ...recent].map((r) => r.professionalId))];
  const svcIds = [...new Set([...openReleases, ...recent].map((r) => r.serviceId))];
  const [pros, svcs, liveOffers] = await Promise.all([
    db.professional.findMany({ where: { id: { in: proIds }, shopId }, select: { id: true, name: true } }),
    db.service.findMany({ where: { id: { in: svcIds }, shopId }, select: { id: true, name: true } }),
    db.slotOffer.findMany({
      where: { shopId, status: 'offered', expiresAt: { gt: now }, releaseId: { in: openReleases.map((r) => r.id) } },
      select: { releaseId: true, kind: true, expiresAt: true },
    }),
  ]);
  const proName = new Map(pros.map((p) => [p.id, p.name]));
  const svcName = new Map(svcs.map((s) => [s.id, s.name]));
  const offerFor = new Map(liveOffers.map((o) => [o.releaseId, o]));

  const filledByIaeva = released.filter((r) => r.status === 'filled' && (r.filledVia === 'advance' || r.filledVia === 'waitlist'));

  return {
    settings: {
      enabled: shop.gapFillEnabled,
      offerTtlMinutes: shop.gapFillOfferTtlMinutes,
      minNoticeMinutes: shop.gapFillMinNoticeMinutes,
      minGainMinutes: shop.gapFillMinGainMinutes,
    },
    clock: { timeZone: shop.timezone, country: shop.country, currency: shop.currency },
    stats: {
      released: released.filter((r) => r.chainDepth === 0).length,
      filledByIaeva: filledByIaeva.length,
      advanced: released.filter((r) => r.status === 'filled' && r.filledVia === 'advance').length,
      fromWaitlist: released.filter((r) => r.status === 'filled' && r.filledVia === 'waitlist').length,
      filledOther: released.filter((r) => r.status === 'filled' && r.filledVia === 'other').length,
      waitlistRevenueMinor: released
        .filter((r) => r.status === 'filled' && r.filledVia === 'waitlist')
        .reduce((sum, r) => sum + (r.valueMinor ?? 0), 0),
      advanceQueue,
      waitlist,
    },
    open: openReleases.map((r) => {
      const offer = offerFor.get(r.id);
      return {
        id: r.id,
        startTime: r.startTime.toISOString(),
        endTime: r.endTime.toISOString(),
        professional: proName.get(r.professionalId) ?? null,
        service: svcName.get(r.serviceId) ?? null,
        offersSent: r.offersSent,
        reason: r.reason,
        chainDepth: r.chainDepth,
        liveOffer: offer ? { kind: offer.kind, expiresAt: offer.expiresAt.toISOString() } : null,
      };
    }),
    recent: recent.map((r) => ({
      id: r.id,
      startTime: r.startTime.toISOString(),
      professional: proName.get(r.professionalId) ?? null,
      service: svcName.get(r.serviceId) ?? null,
      status: r.status,
      filledVia: r.filledVia,
      offersSent: r.offersSent,
      reason: r.reason,
      chainDepth: r.chainDepth,
      closedAt: r.closedAt?.toISOString() ?? null,
    })),
  };
}

export async function GET(request: NextRequest) {
  return withAuthAndRole(async (user: AuthenticatedUser) => {
    if (!user.shopId) return NextResponse.json({ error: 'No shop' }, { status: 403 });
    const data = await load(user.shopId);
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(data);
  }, request, READERS);
}

export async function PUT(request: NextRequest) {
  return withAuthAndRole(async (user: AuthenticatedUser) => {
    if (!user.shopId) return NextResponse.json({ error: 'No shop' }, { status: 403 });
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Cuerpo no válido.' }, { status: 400 });

    const data: Record<string, unknown> = {};
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') return NextResponse.json({ error: 'Valor no válido.', field: 'enabled' }, { status: 422 });
      data.gapFillEnabled = body.enabled;
    }
    const numeric: Array<[keyof typeof LIMITS, string]> = [
      ['offerTtlMinutes', 'gapFillOfferTtlMinutes'],
      ['minNoticeMinutes', 'gapFillMinNoticeMinutes'],
      ['minGainMinutes', 'gapFillMinGainMinutes'],
    ];
    for (const [field, column] of numeric) {
      const v = body[field];
      if (v === undefined) continue;
      const [min, max] = LIMITS[field];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
        return NextResponse.json({ error: `Debe estar entre ${min} y ${max} minutos.`, field }, { status: 422 });
      }
      data[column] = v;
    }

    if (Object.keys(data).length) await db.shop.update({ where: { id: user.shopId }, data });

    // Al apagarlo se cierran los horarios abiertos: nadie más recibe ofertas.
    if (data.gapFillEnabled === false) {
      const now = new Date();
      await db.slotOffer.updateMany({
        where: { shopId: user.shopId, status: 'offered' },
        data: { status: 'cancelled', cancelReason: 'gapfill_disabled', revision: { increment: 1 } },
      });
      await db.slotRelease.updateMany({
        where: { shopId: user.shopId, status: 'open' },
        data: { status: 'cancelled', closedAt: now },
      });
    }

    const out = await load(user.shopId);
    return NextResponse.json(out);
  }, request, ADMINS);
}
