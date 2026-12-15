import { NextResponse, type NextRequest } from 'next/server';
import type { Role } from '@prisma/client';
import { db } from '@/lib/database';
import { withAuthAndRole, type AuthenticatedUser } from '@/lib/auth-middleware';
import { HEX_COLOR, isAcceptingBookings, isValidSlug, slugify } from '@/lib/public-booking/shop';

const ADMINS: Role[] = ['ORG_ADMIN', 'SUPER_ADMIN'];
const READERS: Role[] = ['ORG_ADMIN', 'SUPER_ADMIN', 'TEAM_LEADER'];

const select = {
  name: true, bookingSlug: true, bookingPageEnabled: true, bookingAccentColor: true,
  bookingMinNoticeMinutes: true, bookingHorizonDays: true, subscriptionStatus: true,
  whatsappEnabled: true,
  _count: { select: { services: { where: { isActive: true, isBookable: true } }, professionals: true, hours: true } },
} as const;

type Row = NonNullable<Awaited<ReturnType<typeof load>>>;

function load(shopId: string) {
  return db.shop.findUnique({ where: { id: shopId }, select });
}

/** Propone una dirección libre a partir del nombre de la clínica. */
async function freeSlug(name: string, shopId: string): Promise<string> {
  const base = slugify(name);
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? base : `${base.slice(0, 44)}-${i + 1}`;
    if (!isValidSlug(candidate)) continue;
    const taken = await db.shop.findFirst({ where: { bookingSlug: candidate, NOT: { id: shopId } }, select: { id: true } });
    if (!taken) return candidate;
  }
  return `${base.slice(0, 38)}-${shopId.slice(-8)}`;
}

function view(shop: Row, suggestedSlug: string | null) {
  return {
    slug: shop.bookingSlug,
    suggestedSlug,
    enabled: shop.bookingPageEnabled,
    live: !!shop.bookingSlug && isAcceptingBookings(shop),
    accentColor: shop.bookingAccentColor,
    minNoticeMinutes: shop.bookingMinNoticeMinutes,
    horizonDays: shop.bookingHorizonDays,
    whatsappConnected: shop.whatsappEnabled,
    checks: {
      services: shop._count.services,
      professionals: shop._count.professionals,
      openingHours: shop._count.hours,
    },
  };
}

/** GET /api/shop/booking-page — ajustes de la página pública de reservas. */
export async function GET(request: NextRequest) {
  return withAuthAndRole(async (user: AuthenticatedUser) => {
    if (!user.shopId) return NextResponse.json({ error: 'No shop' }, { status: 403 });
    const shop = await load(user.shopId);
    if (!shop) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(view(shop, shop.bookingSlug ? null : await freeSlug(shop.name, user.shopId)));
  }, request, READERS);
}

/** PUT /api/shop/booking-page — activa, cambia la dirección, el color o las reglas. */
export async function PUT(request: NextRequest) {
  return withAuthAndRole(async (user: AuthenticatedUser) => {
    if (!user.shopId) return NextResponse.json({ error: 'No shop' }, { status: 403 });
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Petición no válida.' }, { status: 400 });
    }

    const data: {
      bookingSlug?: string; bookingPageEnabled?: boolean; bookingAccentColor?: string | null;
      bookingMinNoticeMinutes?: number; bookingHorizonDays?: number;
    } = {};

    if (body.slug !== undefined) {
      const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : '';
      if (!isValidSlug(slug)) {
        return NextResponse.json({
          error: 'La dirección debe tener entre 3 y 48 caracteres: letras minúsculas sin tildes, números y guiones.',
          field: 'slug',
        }, { status: 422 });
      }
      data.bookingSlug = slug;
    }
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') return NextResponse.json({ error: '«enabled» debe ser true o false.' }, { status: 422 });
      data.bookingPageEnabled = body.enabled;
    }
    if (body.accentColor !== undefined) {
      if (body.accentColor !== null && (typeof body.accentColor !== 'string' || !HEX_COLOR.test(body.accentColor))) {
        return NextResponse.json({ error: 'El color debe ser un hex como #0369A1.', field: 'accentColor' }, { status: 422 });
      }
      data.bookingAccentColor = body.accentColor as string | null;
    }
    if (body.minNoticeMinutes !== undefined) {
      const n = Number(body.minNoticeMinutes);
      if (!Number.isInteger(n) || n < 0 || n > 7 * 24 * 60) {
        return NextResponse.json({ error: 'La antelación mínima debe estar entre 0 minutos y 7 días.', field: 'minNoticeMinutes' }, { status: 422 });
      }
      data.bookingMinNoticeMinutes = n;
    }
    if (body.horizonDays !== undefined) {
      const n = Number(body.horizonDays);
      if (!Number.isInteger(n) || n < 1 || n > 365) {
        return NextResponse.json({ error: 'El plazo máximo debe estar entre 1 y 365 días.', field: 'horizonDays' }, { status: 422 });
      }
      data.bookingHorizonDays = n;
    }

    const current = await load(user.shopId);
    if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    // Activar sin dirección: se asigna la propuesta.
    if (data.bookingPageEnabled && !current.bookingSlug && !data.bookingSlug) {
      data.bookingSlug = await freeSlug(current.name, user.shopId);
    }

    try {
      const shop = await db.shop.update({ where: { id: user.shopId }, data, select });
      return NextResponse.json(view(shop, null));
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') {
        return NextResponse.json({ error: 'Esa dirección ya la usa otra clínica. Prueba con otra.', field: 'slug' }, { status: 409 });
      }
      throw e;
    }
  }, request, ADMINS);
}
