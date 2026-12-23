/**
 * Rutas públicas del código por WhatsApp de la reserva online, y `book` exigiendo el
 * justificante. Base de datos, envío y límites simulados.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/database', () => ({ db: {} }));
vi.mock('@/lib/rate-limit', async (orig) => ({
  ...(await orig<typeof import('@/lib/rate-limit')>()),
  checkRateLimit: vi.fn(),
}));
vi.mock('@/lib/public-booking/shop', async (orig) => ({
  ...(await orig<typeof import('@/lib/public-booking/shop')>()),
  loadPublicShop: vi.fn(),
}));
vi.mock('@/lib/public-booking/otp', async (orig) => ({
  ...(await orig<typeof import('@/lib/public-booking/otp')>()),
  issueBookingOtp: vi.fn(),
  verifyBookingOtp: vi.fn(),
  findBookingOtpTemplate: vi.fn(),
}));
vi.mock('@/lib/whatsapp/sender', () => ({ sendWhatsAppAuthCode: vi.fn() }));
vi.mock('@/lib/public-booking/book', async (orig) => ({
  ...(await orig<typeof import('@/lib/public-booking/book')>()),
  bookPublicAppointment: vi.fn(),
}));
vi.mock('@/lib/public-booking/notify', () => ({ notifyPublicBooking: vi.fn().mockResolvedValue(undefined) }));

import { checkRateLimit } from '@/lib/rate-limit';
import { loadPublicShop } from '@/lib/public-booking/shop';
import { issueBookingOtp, verifyBookingOtp, findBookingOtpTemplate } from '@/lib/public-booking/otp';
import { sendWhatsAppAuthCode } from '@/lib/whatsapp/sender';
import { POST as sendPOST } from '@/app/api/public/booking/[slug]/otp/send/route';
import { POST as verifyPOST } from '@/app/api/public/booking/[slug]/otp/verify/route';
import { POST as bookPOST } from '@/app/api/public/booking/[slug]/book/route';
import { POST as mcpPOST } from '@/app/api/mcp/[slug]/route';
import { bookPublicAppointment } from '@/lib/public-booking/book';
import { signBookingProof } from '@/lib/public-booking/otp';

const SHOP = { id: 'shop_1', slug: 'demo', name: 'Clínica Demo', country: 'ES', verificationEnabled: true } as any;
const params = { params: Promise.resolve({ slug: 'demo' }) };

function req(path: string, body: unknown) {
  return new Request(`http://localhost/api/public/booking/demo/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(checkRateLimit).mockResolvedValue({ success: true, remaining: 5 });
  vi.mocked(loadPublicShop).mockResolvedValue(SHOP);
  vi.mocked(findBookingOtpTemplate).mockResolvedValue({ name: 'codigo_reserva_demo', language: 'es' });
  vi.mocked(sendWhatsAppAuthCode).mockResolvedValue({ success: true, messageId: 'wamid.1' });
});

describe('POST otp/send', () => {
  it('con la reserva en pausa no envía nada', async () => {
    vi.mocked(loadPublicShop).mockResolvedValue({ ...SHOP, verificationEnabled: false });
    const res = await sendPOST(req('otp/send', { phone: '612345678' }), params);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('booking_paused');
    expect(issueBookingOtp).not.toHaveBeenCalled();
  });

  it('rechaza un teléfono no válido', async () => {
    const res = await sendPOST(req('otp/send', { phone: '12' }), params);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_phone');
  });

  it('normaliza el teléfono con el país de la clínica y envía con su plantilla', async () => {
    vi.mocked(issueBookingOtp).mockImplementation(async (_db, _args, send) => {
      await send('482913');
      return { ok: true };
    });
    const res = await sendPOST(req('otp/send', { phone: '612 345 678' }), params);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true });
    expect(JSON.stringify(body)).not.toContain('482913');
    expect(vi.mocked(issueBookingOtp).mock.calls[0][1]).toEqual({ shopId: 'shop_1', phone: '34612345678' });
    expect(sendWhatsAppAuthCode).toHaveBeenCalledWith({
      shopId: 'shop_1', to: '34612345678', templateName: 'codigo_reserva_demo', code: '482913', language: 'es',
    });
  });

  it('con el límite por IP agotado responde 429', async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({ success: false, remaining: 0 });
    const res = await sendPOST(req('otp/send', { phone: '612345678' }), params);
    expect(res.status).toBe(429);
  });

  it('con demasiados códigos para ese número responde 429', async () => {
    vi.mocked(issueBookingOtp).mockResolvedValue({ ok: false, reason: 'rate_limited' });
    const res = await sendPOST(req('otp/send', { phone: '612345678' }), params);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('rate_limited');
  });

  it('con el tope de la clínica alcanzado responde 429 y propone WhatsApp', async () => {
    vi.mocked(issueBookingOtp).mockResolvedValue({ ok: false, reason: 'shop_limited' });
    const res = await sendPOST(req('otp/send', { phone: '612345678' }), params);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('shop_limited');
  });

  it('la trampa para bots no envía nada', async () => {
    const res = await sendPOST(req('otp/send', { phone: '612345678', website: 'http://spam' }), params);
    expect(res.status).toBe(200);
    expect(issueBookingOtp).not.toHaveBeenCalled();
  });

  it('si WhatsApp no lo entrega responde 502', async () => {
    vi.mocked(issueBookingOtp).mockResolvedValue({ ok: false, reason: 'send_failed' });
    const res = await sendPOST(req('otp/send', { phone: '612345678' }), params);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe('send_failed');
  });
});

describe('POST otp/verify', () => {
  it('con el código correcto devuelve el justificante', async () => {
    const expiresAt = new Date('2026-12-23T12:30:00Z');
    vi.mocked(verifyBookingOtp).mockResolvedValue({ ok: true, proof: 'p.s', expiresAt });
    const res = await verifyPOST(req('otp/verify', { phone: '612 345 678', code: '482913' }), params);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ proof: 'p.s', expiresAt: expiresAt.toISOString() });
    expect(vi.mocked(verifyBookingOtp).mock.calls[0][1]).toEqual({ shopId: 'shop_1', phone: '34612345678', code: '482913' });
  });

  it('con un código incorrecto responde 400 invalid_code', async () => {
    vi.mocked(verifyBookingOtp).mockResolvedValue({ ok: false, reason: 'invalid' });
    const res = await verifyPOST(req('otp/verify', { phone: '612345678', code: '000000' }), params);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_code');
  });

  it('un código que no son 6 dígitos no llega a comprobarse', async () => {
    const res = await verifyPOST(req('otp/verify', { phone: '612345678', code: 'abc' }), params);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_code');
    expect(verifyBookingOtp).not.toHaveBeenCalled();
  });

  it('caducado y demasiados intentos tienen su propio error', async () => {
    vi.mocked(verifyBookingOtp).mockResolvedValueOnce({ ok: false, reason: 'expired' });
    let res = await verifyPOST(req('otp/verify', { phone: '612345678', code: '000000' }), params);
    expect((await res.json()).error).toBe('expired');
    vi.mocked(verifyBookingOtp).mockResolvedValueOnce({ ok: false, reason: 'too_many_attempts' });
    res = await verifyPOST(req('otp/verify', { phone: '612345678', code: '000000' }), params);
    expect((await res.json()).error).toBe('too_many_attempts');
  });

  it('con la reserva en pausa responde 409', async () => {
    vi.mocked(loadPublicShop).mockResolvedValue({ ...SHOP, verificationEnabled: false });
    const res = await verifyPOST(req('otp/verify', { phone: '612345678', code: '000000' }), params);
    expect(res.status).toBe(409);
  });
});

describe('POST book — exige el código verificado', () => {
  const SECRET = 'test-secret';
  const booking = { serviceId: 'svc_1', professionalId: null, date: '2027-01-10', time: '10:00', name: 'María Pérez', phone: '612 345 678' };
  const proof = (over: Partial<{ shopId: string; phone: string; exp: number }> = {}) =>
    signBookingProof({ shopId: 'shop_1', phone: '34612345678', exp: Date.now() + 60_000, ...over }, SECRET);

  beforeEach(() => {
    vi.stubEnv('BOOKING_OTP_SECRET', SECRET);
    vi.mocked(bookPublicAppointment).mockResolvedValue({
      ok: true, appointmentId: 'a1', start: 's', end: 'e', serviceName: 'Limpieza', professionalName: null,
      durationMinutes: 30, priceMinor: 0, name: 'María Pérez',
    } as any);
  });

  it('con la reserva en pausa responde 409 sin reservar', async () => {
    vi.mocked(loadPublicShop).mockResolvedValue({ ...SHOP, verificationEnabled: false });
    const res = await bookPOST(req('book', { ...booking, verificationProof: proof() }), params);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('booking_paused');
    expect(bookPublicAppointment).not.toHaveBeenCalled();
  });

  it('sin justificante responde 403', async () => {
    const res = await bookPOST(req('book', booking), params);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('verification_required');
    expect(bookPublicAppointment).not.toHaveBeenCalled();
  });

  it('con justificante del mismo teléfono, escrito de otra forma, reserva', async () => {
    const res = await bookPOST(req('book', { ...booking, verificationProof: proof() }), params);
    expect(res.status).toBe(201);
    expect(bookPublicAppointment).toHaveBeenCalled();
  });

  it('con justificante de otra clínica, de otro teléfono o caducado responde 403', async () => {
    for (const p of [proof({ shopId: 'shop_2' }), proof({ phone: '34600000000' }), proof({ exp: Date.now() - 1 })]) {
      const res = await bookPOST(req('book', { ...booking, verificationProof: p }), params);
      expect(res.status).toBe(403);
    }
    expect(bookPublicAppointment).not.toHaveBeenCalled();
  });

  it('sin secreto configurado no reserva aunque traiga justificante', async () => {
    vi.stubEnv('BOOKING_OTP_SECRET', '');
    const res = await bookPOST(req('book', { ...booking, verificationProof: proof() }), params);
    expect([403, 409]).toContain(res.status);
    expect(bookPublicAppointment).not.toHaveBeenCalled();
  });
});

describe('POST /api/mcp/<slug> — el conector también exige el código', () => {
  const mcp = (name: string, args: Record<string, unknown>) =>
    mcpPOST(new Request('http://localhost/api/mcp/demo', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }), params);
  const mcpShop = { ...SHOP, services: [{ id: 'svc_1', name: 'Limpieza', durationMinutes: 30 }], professionals: [] };

  beforeEach(() => {
    vi.mocked(loadPublicShop).mockResolvedValue(mcpShop);
    vi.mocked(issueBookingOtp).mockImplementation(async (_db, _args, send) => {
      await send('482913');
      return { ok: true };
    });
  });

  it('send_verification_code envía con la plantilla de la clínica y el teléfono normalizado', async () => {
    const res = await mcp('send_verification_code', { phone: '612 345 678' });
    const body = await res.json();
    expect(body.result.isError).toBe(false);
    expect(sendWhatsAppAuthCode).toHaveBeenCalledWith({
      shopId: 'shop_1', to: '34612345678', templateName: 'codigo_reserva_demo', code: '482913', language: 'es',
    });
  });

  it('book_appointment con un código incorrecto no reserva', async () => {
    vi.mocked(verifyBookingOtp).mockResolvedValue({ ok: false, reason: 'invalid' });
    const res = await mcp('book_appointment', {
      serviceId: 'svc_1', date: '2027-01-10', time: '10:00', name: 'María Pérez', phone: '612 345 678', verificationCode: '000000',
    });
    const body = await res.json();
    expect(body.result.structuredContent.error).toBe('invalid_code');
    expect(vi.mocked(verifyBookingOtp).mock.calls[0][1]).toEqual({ shopId: 'shop_1', phone: '34612345678', code: '000000' });
    expect(bookPublicAppointment).not.toHaveBeenCalled();
  });

  it('book_appointment con el código correcto reserva', async () => {
    vi.mocked(verifyBookingOtp).mockResolvedValue({ ok: true, proof: 'p.s', expiresAt: new Date() });
    vi.mocked(bookPublicAppointment).mockResolvedValue({
      ok: true, appointmentId: 'a1', start: 's', end: 'e', serviceName: 'Limpieza', professionalName: 'X',
      durationMinutes: 30, priceMinor: 0, name: 'María Pérez',
    } as any);
    const res = await mcp('book_appointment', {
      serviceId: 'svc_1', date: '2027-01-10', time: '10:00', name: 'María Pérez', phone: '612 345 678', verificationCode: '482913',
    });
    const body = await res.json();
    expect(body.result.structuredContent.booked).toBe(true);
  });

  it('book_appointment acepta un justificante firmado para este teléfono en lugar del código', async () => {
    vi.stubEnv('BOOKING_OTP_SECRET', 'test-secret');
    vi.mocked(bookPublicAppointment).mockResolvedValue({
      ok: true, appointmentId: 'a1', start: 's', end: 'e', serviceName: 'Limpieza', professionalName: 'X',
      durationMinutes: 30, priceMinor: 0, name: 'María Pérez',
    } as any);
    const good = signBookingProof({ shopId: 'shop_1', phone: '34612345678', exp: Date.now() + 60_000 }, 'test-secret');
    const res = await mcp('book_appointment', {
      serviceId: 'svc_1', date: '2027-01-10', time: '10:00', name: 'María Pérez', phone: '612 345 678', verificationProof: good,
    });
    expect((await res.json()).result.structuredContent.booked).toBe(true);
    expect(verifyBookingOtp).not.toHaveBeenCalled();

    const other = signBookingProof({ shopId: 'shop_2', phone: '34612345678', exp: Date.now() + 60_000 }, 'test-secret');
    vi.mocked(bookPublicAppointment).mockClear();
    const res2 = await mcp('book_appointment', {
      serviceId: 'svc_1', date: '2027-01-10', time: '10:00', name: 'María Pérez', phone: '612 345 678', verificationProof: other,
    });
    expect((await res2.json()).result.structuredContent.error).toBe('verification_required');
    expect(bookPublicAppointment).not.toHaveBeenCalled();
  });
});
