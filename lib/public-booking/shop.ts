/**
 * Página pública de reservas: qué clínica se publica y con qué datos.
 *
 * Solo sale lo que la clínica ya enseña a cualquier paciente: nombre, logo, dirección,
 * servicios reservables con precio y duración, y nombres de profesionales. Nada de
 * credenciales, ni de pacientes, ni de identificadores de cuentas.
 */

import type { PrismaClient } from '@prisma/client';
import { countryConfig } from '@/lib/localization/countries';
import { canVerifyBookings } from './otp';
import { uses24hClock } from '@/lib/localization/datetime';
import { NO_SERVICE_STATUSES } from '@/lib/billing/access';

/** Direcciones que no puede ocupar una clínica: confundirían o suplantarían. */
export const RESERVED_SLUGS = new Set([
  'admin', 'api', 'app', 'iaeva', 'login', 'signup', 'dashboard', 'embed', 'widget',
  'soporte', 'support', 'ayuda', 'help', 'test', 'demo', 'www', 'static', 'public',
]);

export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug) && !slug.includes('--') && !RESERVED_SLUGS.has(slug);
}

/** «Clínica Dental Sonrisa, S.R.L.» → «clinica-dental-sonrisa-srl». */
export function slugify(name: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return s.length >= 3 ? s : `clinica-${s || 'iaeva'}`.slice(0, 48);
}

export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function isAcceptingBookings(shop: { bookingPageEnabled: boolean; subscriptionStatus: string | null }): boolean {
  // Los mismos estados que silencian al asistente (lib/billing/access.ts).
  return shop.bookingPageEnabled && !NO_SERVICE_STATUSES.has(shop.subscriptionStatus ?? '');
}

export interface PublicService {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceMinor: number;
  prepInstructions: string | null;
  /** Revisión periódica en días (null = no aplica). */
  recallDays: number | null;
}

export interface PublicProfessional {
  id: string;
  name: string;
}

export interface PublicShop {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  address: string | null;
  logoUrl: string | null;
  website: string | null;
  country: string;
  locale: string;
  timeZone: string;
  /** Nombre legible de la zona, p. ej. «Santo Domingo». */
  timeZoneLabel: string;
  hour12: boolean;
  currency: string;
  accentColor: string | null;
  /** Número público de WhatsApp de la clínica, en formato wa_id. `null` si no está conectado. */
  whatsapp: string | null;
  /** La clínica puede enviar el código por WhatsApp; si no, la reserva online está en pausa. */
  verificationEnabled: boolean;
  minNoticeMinutes: number;
  horizonDays: number;
  services: PublicService[];
  professionals: PublicProfessional[];
}

function timeZoneLabel(country: string, tz: string): string {
  const known = countryConfig(country).timezones.find((t) => t.id === tz);
  if (known) return known.label;
  return tz.split('/').at(-1)!.replace(/_/g, ' ');
}

/**
 * Carga la clínica publicada en `slug`. `null` si no existe, si la página está apagada o
 * si la suscripción ya no permite recibir reservas: las tres se ven igual desde fuera.
 */
export async function loadPublicShop(db: PrismaClient, slug: string): Promise<PublicShop | null> {
  const clean = slug.trim().toLowerCase();
  if (!SLUG_PATTERN.test(clean)) return null;

  const shop = await db.shop.findUnique({
    where: { bookingSlug: clean },
    select: {
      id: true, name: true, description: true, address: true, logoUrl: true, website: true,
      country: true, timezone: true, currency: true,
      bookingSlug: true, bookingPageEnabled: true, bookingAccentColor: true,
      bookingMinNoticeMinutes: true, bookingHorizonDays: true,
      subscriptionStatus: true, whatsappEnabled: true, whatsappPhoneNumber: true,
      whatsappProvider: true, metaPhoneNumberId: true,
      services: {
        where: { isActive: true, isBookable: true, duration: { gt: 0 } },
        orderBy: [{ name: 'asc' }],
        select: { id: true, name: true, description: true, duration: true, priceMinor: true, prepInstructions: true, recallDays: true },
      },
      professionals: { orderBy: { createdAt: 'asc' }, select: { id: true, name: true } },
    },
  });
  if (!shop || !shop.bookingSlug || !isAcceptingBookings(shop)) return null;

  const cfg = countryConfig(shop.country);
  const whatsapp = shop.whatsappEnabled && shop.whatsappPhoneNumber
    ? shop.whatsappPhoneNumber.replace(/\D/g, '') || null
    : null;
  const verificationEnabled = await canVerifyBookings(db, {
    id: shop.id,
    whatsappProvider: shop.whatsappProvider,
    whatsappEnabled: shop.whatsappEnabled,
    metaPhoneNumberId: shop.metaPhoneNumberId,
  });

  return {
    id: shop.id,
    slug: shop.bookingSlug,
    name: shop.name,
    description: shop.description,
    address: shop.address,
    logoUrl: shop.logoUrl,
    website: shop.website,
    country: shop.country,
    locale: cfg.locale,
    timeZone: shop.timezone,
    timeZoneLabel: timeZoneLabel(shop.country, shop.timezone),
    hour12: !uses24hClock(shop.country),
    currency: shop.currency,
    accentColor: shop.bookingAccentColor && HEX_COLOR.test(shop.bookingAccentColor) ? shop.bookingAccentColor : null,
    whatsapp,
    verificationEnabled,
    minNoticeMinutes: Math.max(0, shop.bookingMinNoticeMinutes),
    horizonDays: Math.min(365, Math.max(1, shop.bookingHorizonDays)),
    services: shop.services.map((s) => ({
      id: s.id, name: s.name, description: s.description, durationMinutes: s.duration,
      priceMinor: s.priceMinor, prepInstructions: s.prepInstructions, recallDays: s.recallDays,
    })),
    professionals: shop.professionals,
  };
}
