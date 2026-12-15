import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { checkRateLimit, extractIP, hashIdentifier, rateLimitResponse } from '@/lib/rate-limit';
import { loadPublicShop } from '@/lib/public-booking/shop';
import { bookPublicAppointment, parseBookRequest } from '@/lib/public-booking/book';
import { notifyPublicBooking } from '@/lib/public-booking/notify';

/**
 * POST /api/public/booking/<slug>/book
 *
 * Reserva desde la página pública o el widget. El campo `website` es una trampa para bots:
 * una persona no lo ve ni lo rellena.
 */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const ip = extractIP(req);
  const limit = await checkRateLimit(ip, 'bookingWrite');
  if (!limit.success) return rateLimitResponse();

  const { slug } = await params;
  const shop = await loadPublicShop(db, slug);
  if (!shop) return NextResponse.json({ error: 'not_found', message: 'Esta clínica no acepta reservas online ahora mismo.' }, { status: 404 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_body', message: 'Petición no válida.' }, { status: 400 });
  }

  // Trampa para bots: se responde como si nada para no enseñarles a esquivarla.
  if (body && typeof body === 'object' && typeof (body as Record<string, unknown>).website === 'string'
    && ((body as Record<string, unknown>).website as string).trim() !== '') {
    return NextResponse.json({ error: 'slot_unavailable', message: 'Esa hora se acaba de ocupar. Elige otra.' }, { status: 409 });
  }

  const parsed = parseBookRequest(body);
  if ('ok' in parsed) {
    return NextResponse.json({ error: parsed.code, message: parsed.message, field: parsed.field }, { status: parsed.status });
  }

  const phoneLimit = await checkRateLimit(`${shop.id}:${hashIdentifier(parsed.phone.replace(/\D/g, ''))}`, 'bookingWrite');
  if (!phoneLimit.success) return rateLimitResponse();

  const outcome = await bookPublicAppointment(db, shop, parsed);
  if (!outcome.ok) {
    return NextResponse.json({ error: outcome.code, message: outcome.message, field: outcome.field }, { status: outcome.status });
  }

  // Confirmación al paciente y aviso a la clínica. Esperados (una función serverless puede
  // terminar antes), pero sin tumbar la reserva si fallan.
  await notifyPublicBooking(db, shop, outcome).catch((e) => console.error('[public-booking] notify', e));

  return NextResponse.json({
    appointment: {
      start: outcome.start,
      end: outcome.end,
      serviceName: outcome.serviceName,
      professionalName: outcome.professionalName,
      durationMinutes: outcome.durationMinutes,
      priceMinor: outcome.priceMinor,
      name: outcome.name,
    },
  }, { status: 201 });
}
