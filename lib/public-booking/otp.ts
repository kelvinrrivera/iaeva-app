/**
 * Verificación por WhatsApp de la reserva online pública.
 *
 * El paciente recibe un código de 6 dígitos desde el número de la clínica (plantilla
 * AUTHENTICATION `codigo_reserva_<slug>`). Al acertarlo obtiene un justificante firmado,
 * ligado a la clínica y al teléfono, que `book` exige para crear la cita.
 *
 * Falla cerrado: sin `BOOKING_OTP_SECRET` o sin plantilla aprobada la clínica no puede
 * verificar y la reserva online queda en pausa.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

export const BOOKING_OTP_TTL_MS = 10 * 60_000;
export const BOOKING_OTP_MAX_ATTEMPTS = 5;
/** Códigos por teléfono y clínica dentro de BOOKING_OTP_TTL_MS. */
export const BOOKING_OTP_MAX_SENDS = 3;
export const BOOKING_PROOF_TTL_MS = 30 * 60_000;
/**
 * Topes por clínica: cada código lo paga la clínica y escribir a desconocidos en bucle baja
 * la calidad de su número en Meta. Por encima, la página propone escribir por WhatsApp.
 */
export const BOOKING_OTP_SHOP_MAX_PER_HOUR = 30;
export const BOOKING_OTP_SHOP_MAX_PER_DAY = 150;

const PURPOSE = 'booking';
const TEMPLATE_PURPOSE = 'booking_otp';

type Db = Pick<PrismaClient, 'otpCode' | 'whatsAppTemplate'>;

export interface VerifiableShop {
  id: string;
  whatsappProvider: string | null;
  whatsappEnabled: boolean;
  metaPhoneNumberId: string | null;
}

export function bookingOtpSecret(): string | null {
  const secret = process.env.BOOKING_OTP_SECRET;
  return secret && secret.trim() ? secret : null;
}

/** La plantilla aprobada con la que se envía el código, o null. */
export async function findBookingOtpTemplate(
  db: Db,
  shopId: string
): Promise<{ name: string; language: string } | null> {
  return db.whatsAppTemplate.findFirst({
    where: { shopId, purpose: TEMPLATE_PURPOSE, status: 'APPROVED' },
    select: { name: true, language: true },
  });
}

export async function canVerifyBookings(db: Db, shop: VerifiableShop): Promise<boolean> {
  if (!bookingOtpSecret()) return false;
  if (shop.whatsappProvider !== 'META' || !shop.whatsappEnabled || !shop.metaPhoneNumberId) return false;
  return (await findBookingOtpTemplate(db, shop.id)) !== null;
}

function hmac(secret: string, value: string): Buffer {
  return createHmac('sha256', secret).update(value).digest();
}

function hashCode(secret: string, shopId: string, phone: string, code: string): string {
  return hmac(secret, `${shopId}:${phone}:${code}`).toString('hex');
}

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Genera y envía un código. `phone` llega ya normalizado (E.164).
 * `send` hace el envío real; si falla, el código no queda guardado.
 */
export async function issueBookingOtp(
  db: Db,
  args: { shopId: string; phone: string },
  send: (code: string) => Promise<{ success: boolean }>
): Promise<{ ok: true } | { ok: false; reason: 'rate_limited' | 'shop_limited' | 'send_failed' }> {
  const secret = bookingOtpSecret();
  if (!secret) return { ok: false, reason: 'send_failed' };

  const now = Date.now();
  const recent = await db.otpCode.count({
    where: {
      shopId: args.shopId,
      phoneNumber: args.phone,
      purpose: PURPOSE,
      createdAt: { gte: new Date(now - BOOKING_OTP_TTL_MS) },
    },
  });
  if (recent >= BOOKING_OTP_MAX_SENDS) return { ok: false, reason: 'rate_limited' };

  const [lastHour, lastDay] = await Promise.all([
    db.otpCode.count({ where: { shopId: args.shopId, purpose: PURPOSE, createdAt: { gte: new Date(now - 3_600_000) } } }),
    db.otpCode.count({ where: { shopId: args.shopId, purpose: PURPOSE, createdAt: { gte: new Date(now - 86_400_000) } } }),
  ]);
  if (lastHour >= BOOKING_OTP_SHOP_MAX_PER_HOUR || lastDay >= BOOKING_OTP_SHOP_MAX_PER_DAY) {
    return { ok: false, reason: 'shop_limited' };
  }

  const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
  const row = await db.otpCode.create({
    data: {
      shopId: args.shopId,
      phoneNumber: args.phone,
      purpose: PURPOSE,
      code: hashCode(secret, args.shopId, args.phone, code),
      expiresAt: new Date(now + BOOKING_OTP_TTL_MS),
    },
    select: { id: true },
  });

  let sent = false;
  try {
    sent = (await send(code)).success;
  } catch {
    sent = false;
  }
  if (!sent) {
    await db.otpCode.delete({ where: { id: row.id } }).catch(() => undefined);
    return { ok: false, reason: 'send_failed' };
  }
  return { ok: true };
}

/**
 * Comprueba el código contra el último emitido y sin usar para esa clínica y teléfono.
 * Cada comprobación consume un intento de forma atómica, también con peticiones simultáneas.
 */
export async function verifyBookingOtp(
  db: Db,
  args: { shopId: string; phone: string; code: string },
  now: Date = new Date()
): Promise<
  | { ok: true; proof: string; expiresAt: Date }
  | { ok: false; reason: 'invalid' | 'expired' | 'too_many_attempts' }
> {
  const secret = bookingOtpSecret();
  if (!secret) return { ok: false, reason: 'invalid' };

  const latest = await db.otpCode.findFirst({
    where: { shopId: args.shopId, phoneNumber: args.phone, purpose: PURPOSE, verifiedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, code: true, expiresAt: true },
  });
  if (!latest) return { ok: false, reason: 'invalid' };
  if (latest.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' };

  const counted = await db.otpCode.updateMany({
    where: { id: latest.id, verifiedAt: null, attempts: { lt: BOOKING_OTP_MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (counted.count === 0) return { ok: false, reason: 'too_many_attempts' };

  const given = Buffer.from(hashCode(secret, args.shopId, args.phone, args.code.trim()), 'hex');
  if (!safeEqual(given, Buffer.from(latest.code, 'hex'))) return { ok: false, reason: 'invalid' };

  // Un solo uso, también si dos peticiones aciertan a la vez.
  const used = await db.otpCode.updateMany({
    where: { id: latest.id, verifiedAt: null },
    data: { verifiedAt: now },
  });
  if (used.count === 0) return { ok: false, reason: 'invalid' };

  const exp = now.getTime() + BOOKING_PROOF_TTL_MS;
  return {
    ok: true,
    proof: signBookingProof({ shopId: args.shopId, phone: args.phone, exp }, secret),
    expiresAt: new Date(exp),
  };
}

/** `base64url(JSON {s, p, e}).base64url(HMAC)`. */
export function signBookingProof(p: { shopId: string; phone: string; exp: number }, secret: string): string {
  const payload = Buffer.from(JSON.stringify({ s: p.shopId, p: p.phone, e: p.exp })).toString('base64url');
  return `${payload}.${hmac(secret, payload).toString('base64url')}`;
}

export function verifyBookingProof(
  proof: string,
  expected: { shopId: string; phone: string },
  secret: string,
  now: number = Date.now()
): boolean {
  if (typeof proof !== 'string') return false;
  const parts = proof.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const [payload, sig] = parts;
  if (!safeEqual(Buffer.from(sig, 'base64url'), hmac(secret, payload))) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return (
      data?.s === expected.shopId &&
      data?.p === expected.phone &&
      typeof data?.e === 'number' &&
      data.e > now
    );
  } catch {
    return false;
  }
}
