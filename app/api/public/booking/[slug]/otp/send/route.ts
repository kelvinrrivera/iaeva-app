import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { checkRateLimit, extractIP, rateLimitResponse } from '@/lib/rate-limit';
import { loadPublicShop } from '@/lib/public-booking/shop';
import { findBookingOtpTemplate, issueBookingOtp } from '@/lib/public-booking/otp';
import { normalizePhone, phoneExample } from '@/lib/phone';
import { sendWhatsAppAuthCode } from '@/lib/whatsapp/sender';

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
  if (!shop.verificationEnabled) {
    return NextResponse.json({ error: 'booking_paused', message: 'Esta clínica atiende las reservas por WhatsApp.' }, { status: 409 });
  }

  const body = await req.json().catch(() => null);
  const raw = body && typeof body === 'object' && typeof body.phone === 'string' ? body.phone.slice(0, 40) : '';
  const phone = normalizePhone(raw, shop.country);
  if (!phone) {
    return NextResponse.json({
      error: 'invalid_phone',
      message: `Ese número no parece válido. Ejemplo: ${phoneExample(shop.country)}, o con prefijo internacional (+34…).`,
    }, { status: 400 });
  }

  const template = await findBookingOtpTemplate(db, shop.id);
  if (!template) {
    return NextResponse.json({ error: 'booking_paused', message: 'Esta clínica atiende las reservas por WhatsApp.' }, { status: 409 });
  }

  const result = await issueBookingOtp(db, { shopId: shop.id, phone }, (code) =>
    sendWhatsAppAuthCode({ shopId: shop.id, to: phone, templateName: template.name, code, language: template.language })
  );
  if (!result.ok && result.reason === 'rate_limited') {
    return NextResponse.json({ error: 'rate_limited', message: 'Ya te enviamos varios códigos. Espera unos minutos y vuelve a intentarlo.' }, { status: 429 });
  }
  if (!result.ok) {
    return NextResponse.json({ error: 'send_failed', message: 'No pudimos enviarte el código por WhatsApp. Revisa el número e inténtalo de nuevo.' }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
