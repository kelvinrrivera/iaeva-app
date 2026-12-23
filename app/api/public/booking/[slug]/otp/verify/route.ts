import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { checkRateLimit, extractIP, rateLimitResponse } from '@/lib/rate-limit';
import { loadPublicShop } from '@/lib/public-booking/shop';
import { verifyBookingOtp } from '@/lib/public-booking/otp';
import { normalizePhone } from '@/lib/phone';

const ERRORS = {
  invalid: { error: 'invalid_code', message: 'El código no es correcto.' },
  expired: { error: 'expired', message: 'El código ha caducado. Pide otro.' },
  too_many_attempts: { error: 'too_many_attempts', message: 'Demasiados intentos. Pide un código nuevo.' },
} as const;

/**
 * POST /api/public/booking/<slug>/otp/verify   body: { phone, code }
 *
 * Comprueba el código y devuelve un justificante firmado (30 min) que `book` exige.
 * Los intentos por código los limita la base de datos; aquí solo se frena por IP.
 */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const limit = await checkRateLimit(`otp-verify:${extractIP(req)}`, 'bookingRead');
  if (!limit.success) return rateLimitResponse();

  const { slug } = await params;
  const shop = await loadPublicShop(db, slug);
  if (!shop) return NextResponse.json({ error: 'not_found', message: 'Esta clínica no acepta reservas online ahora mismo.' }, { status: 404 });
  if (!shop.verificationEnabled) {
    return NextResponse.json({ error: 'booking_paused', message: 'Esta clínica atiende las reservas por WhatsApp.' }, { status: 409 });
  }

  const body = await req.json().catch(() => null);
  const raw = body && typeof body === 'object' && typeof body.phone === 'string' ? body.phone.slice(0, 40) : '';
  const phone = normalizePhone(raw, shop.country);
  if (!phone) return NextResponse.json({ error: 'invalid_phone', message: 'Ese número no parece válido.' }, { status: 400 });

  const code = body && typeof body.code === 'string' ? body.code.trim() : '';
  if (!/^\d{6}$/.test(code)) return NextResponse.json(ERRORS.invalid, { status: 400 });

  const result = await verifyBookingOtp(db, { shopId: shop.id, phone, code });
  if (!result.ok) return NextResponse.json(ERRORS[result.reason], { status: 400 });
  return NextResponse.json({ proof: result.proof, expiresAt: result.expiresAt.toISOString() });
}
