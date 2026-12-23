/**
 * Pedir y comprobar el código de la reserva online, con los mismos mensajes para la página
 * pública (`otp/send`, `otp/verify`) y para el conector MCP.
 */
import type { PrismaClient } from '@prisma/client';
import { normalizePhone, phoneExample } from '@/lib/phone';
import { sendWhatsAppAuthCode } from '@/lib/whatsapp/sender';
import { findBookingOtpTemplate, issueBookingOtp, verifyBookingOtp } from './otp';
import type { PublicShop } from './shop';

export interface CodeFailure {
  ok: false;
  status: number;
  error: string;
  message: string;
}

const PAUSED: CodeFailure = { ok: false, status: 409, error: 'booking_paused', message: 'Esta clínica atiende las reservas por WhatsApp.' };

const VERIFY_ERRORS = {
  invalid: { error: 'invalid_code', message: 'El código no es correcto.' },
  expired: { error: 'expired', message: 'El código ha caducado. Pide otro.' },
  too_many_attempts: { error: 'too_many_attempts', message: 'Demasiados intentos. Pide un código nuevo.' },
} as const;

type Shop = Pick<PublicShop, 'id' | 'country' | 'verificationEnabled'>;

/** Envía el código al teléfono (cualquier formato) desde el WhatsApp de la clínica. */
export async function requestBookingCode(db: PrismaClient, shop: Shop, rawPhone: unknown): Promise<{ ok: true } | CodeFailure> {
  if (!shop.verificationEnabled) return PAUSED;
  const phone = normalizePhone(typeof rawPhone === 'string' ? rawPhone.slice(0, 40) : '', shop.country);
  if (!phone) {
    return {
      ok: false, status: 400, error: 'invalid_phone',
      message: `Ese número no parece válido. Ejemplo: ${phoneExample(shop.country)}, o con prefijo internacional (+34…).`,
    };
  }
  const template = await findBookingOtpTemplate(db, shop.id);
  if (!template) return PAUSED;

  const result = await issueBookingOtp(db, { shopId: shop.id, phone }, (code) =>
    sendWhatsAppAuthCode({ shopId: shop.id, to: phone, templateName: template.name, code, language: template.language })
  );
  if (result.ok) return { ok: true };
  if (result.reason === 'rate_limited') {
    return { ok: false, status: 429, error: 'rate_limited', message: 'Ya te enviamos varios códigos. Espera unos minutos y vuelve a intentarlo.' };
  }
  if (result.reason === 'shop_limited') {
    return { ok: false, status: 429, error: 'shop_limited', message: 'Ahora mismo no podemos enviar más códigos. Escribe a la clínica por WhatsApp para pedir tu cita.' };
  }
  return { ok: false, status: 502, error: 'send_failed', message: 'No pudimos enviarte el código por WhatsApp. Revisa el número e inténtalo de nuevo.' };
}

/** Comprueba el código. Devuelve el justificante firmado para `book`. */
export async function confirmBookingCode(
  db: PrismaClient,
  shop: Shop,
  rawPhone: unknown,
  rawCode: unknown
): Promise<{ ok: true; proof: string; expiresAt: Date } | CodeFailure> {
  if (!shop.verificationEnabled) return PAUSED;
  const phone = normalizePhone(typeof rawPhone === 'string' ? rawPhone.slice(0, 40) : '', shop.country);
  if (!phone) return { ok: false, status: 400, error: 'invalid_phone', message: 'Ese número no parece válido.' };
  const code = typeof rawCode === 'string' ? rawCode.trim() : '';
  if (!/^\d{6}$/.test(code)) return { ok: false, status: 400, ...VERIFY_ERRORS.invalid };

  const result = await verifyBookingOtp(db, { shopId: shop.id, phone, code });
  if (!result.ok) return { ok: false, status: 400, ...VERIFY_ERRORS[result.reason] };
  return result;
}
