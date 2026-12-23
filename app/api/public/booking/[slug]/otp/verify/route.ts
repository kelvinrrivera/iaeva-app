import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { checkRateLimit, extractIP, rateLimitResponse } from '@/lib/rate-limit';
import { loadPublicShop } from '@/lib/public-booking/shop';
import { confirmBookingCode } from '@/lib/public-booking/otp-actions';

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

  const body = await req.json().catch(() => null);
  const b = body && typeof body === 'object' ? body : {};
  const result = await confirmBookingCode(db, shop, b.phone, b.code);
  if (!result.ok) return NextResponse.json({ error: result.error, message: result.message }, { status: result.status });
  return NextResponse.json({ proof: result.proof, expiresAt: result.expiresAt.toISOString() });
}
