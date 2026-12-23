import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { checkRateLimit, extractIP, hashIdentifier, rateLimitResponse } from '@/lib/rate-limit';
import { loadPublicShop } from '@/lib/public-booking/shop';
import { loadRangeAvailability } from '@/lib/public-booking/availability';
import { bookPublicAppointment } from '@/lib/public-booking/book';
import { notifyPublicBooking } from '@/lib/public-booking/notify';
import { handleMcpMessage, type McpDeps } from '@/lib/mcp/booking-server';
import { confirmBookingCode, requestBookingCode } from '@/lib/public-booking/otp-actions';
import { bookingOtpSecret, verifyBookingProof } from '@/lib/public-booking/otp';
import { normalizePhone } from '@/lib/phone';

/**
 * POST /api/mcp/<slug>
 *
 * Conector MCP público de la clínica (transporte Streamable HTTP, sin estado). Sirve a los
 * asistentes de IA las mismas reglas que la página pública de reservas: si la página está
 * apagada o la suscripción no permite reservas, el conector tampoco existe.
 */
export const dynamic = 'force-dynamic';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id',
  'Cache-Control': 'no-store',
};

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/** Sin flujo de eventos del servidor: el cliente debe usar POST. */
export function GET() {
  return new NextResponse(null, { status: 405, headers: { ...CORS, Allow: 'POST, OPTIONS' } });
}

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const ip = extractIP(req);
  const limit = await checkRateLimit(ip, 'bookingRead');
  if (!limit.success) return rateLimitResponse();

  const { slug } = await params;
  const shop = await loadPublicShop(db, slug);
  if (!shop) {
    return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Esta clínica no acepta reservas online ahora mismo.' } }, { status: 404, headers: CORS });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400, headers: CORS });
  }

  const deps: McpDeps = {
    shop,
    now: new Date(),
    async availability({ serviceId, professionalId, from, days }) {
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
      return Object.fromEntries(Object.entries(byDay).map(([d, opts]) => [d, opts.map((o) => o.time)]));
    },
    async allowPhone(phone) {
      const byIp = await checkRateLimit(ip, 'bookingWrite');
      if (!byIp.success) return false;
      const byPhone = await checkRateLimit(`${shop.id}:${hashIdentifier(phone.replace(/\D/g, ''))}`, 'bookingWrite');
      return byPhone.success;
    },
    book: (request) => bookPublicAppointment(db, shop, request),
    afterBook: (outcome) => notifyPublicBooking(db, shop, outcome).catch((e) => console.error('[mcp] notify', e)),
    // El mismo código por WhatsApp que exige la página pública: sin él no se reserva.
    async sendCode(phone) {
      const byIp = await checkRateLimit(`otp-send:${ip}`, 'bookingWrite');
      if (!byIp.success) return { ok: false, code: 'rate_limited', message: 'Demasiados intentos seguidos. Prueba más tarde.' };
      const r = await requestBookingCode(db, shop, phone);
      return r.ok ? r : { ok: false, code: r.error, message: r.message };
    },
    async verifyCode(phone, code) {
      const r = await confirmBookingCode(db, shop, phone, code);
      return r.ok ? { ok: true, proof: r.proof } : { ok: false, code: r.error, message: r.message };
    },
    checkProof(phone, proof) {
      const secret = bookingOtpSecret();
      const normalized = normalizePhone(phone, shop.country);
      return !!secret && !!normalized && verifyBookingProof(proof, { shopId: shop.id, phone: normalized }, secret);
    },
  };

  // Lotes (protocolo 2025-03-26) o un único mensaje.
  if (Array.isArray(body)) {
    if (body.length === 0 || body.length > 10) {
      return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }, { status: 400, headers: CORS });
    }
    const replies = (await Promise.all(body.map((m) => handleMcpMessage(m, deps)))).filter((r) => r !== null);
    return replies.length ? NextResponse.json(replies, { headers: CORS }) : new NextResponse(null, { status: 202, headers: CORS });
  }

  const reply = await handleMcpMessage(body, deps);
  if (!reply) return new NextResponse(null, { status: 202, headers: CORS });
  return NextResponse.json(reply, { headers: CORS });
}
