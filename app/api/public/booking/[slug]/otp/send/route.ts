import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { checkRateLimit, extractIP, rateLimitResponse } from '@/lib/rate-limit';
import { loadPublicShop } from '@/lib/public-booking/shop';
import { requestBookingCode } from '@/lib/public-booking/otp-actions';

/**
 * POST /api/public/booking/<slug>/otp/send   body: { phone }
 *
 * Envía al paciente, desde el número de WhatsApp de la clínica, el código que confirma que
 * el teléfono es suyo. El código nunca vuelve en la respuesta.
 */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const limit = await checkRateLimit(`otp-send:${extractIP(req)}`, 'bookingWrite');
  if (!limit.success) return rateLimitResponse();

  const { slug } = await params;
  const shop = await loadPublicShop(db, slug);
  if (!shop) return NextResponse.json({ error: 'not_found', message: 'Esta clínica no acepta reservas online ahora mismo.' }, { status: 404 });

  const body = await req.json().catch(() => null);
  // Trampa para bots (como en `book`): se responde como si se hubiera enviado.
  if (body && typeof body === 'object' && typeof body.website === 'string' && body.website.trim() !== '') {
    return NextResponse.json({ ok: true });
  }
  const result = await requestBookingCode(db, shop, body && typeof body === 'object' ? body.phone : undefined);
  if (!result.ok) return NextResponse.json({ error: result.error, message: result.message }, { status: result.status });
  return NextResponse.json({ ok: true });
}
