/**
 * Código por WhatsApp de la reserva online contra PostgreSQL real: cuándo puede verificar
 * una clínica, emisión con límite, intentos atómicos, caducidad, reenvío y un solo uso.
 * Datos sintéticos; el envío está simulado.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';
import {
  canVerifyBookings,
  issueBookingOtp,
  verifyBookingOtp,
  verifyBookingProof,
} from '@/lib/public-booking/otp';

let edb: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;
let shopId: string;
let otherShopId: string;
const PHONE = '+34612345678';

beforeAll(async () => {
  neutraliseProviderCredentials();
  edb = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: edb.url, DIRECT_URL: edb.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(edb.url));
  const meta = { whatsappProvider: 'META' as const, whatsappEnabled: true, metaPhoneNumberId: 'PNID_1' };
  shopId = (await prisma.shop.create({ data: { name: 'Clínica A', ...meta } })).id;
  otherShopId = (await prisma.shop.create({ data: { name: 'Clínica B', ...meta, metaPhoneNumberId: 'PNID_2' } })).id;
});

afterAll(async () => {
  await disconnect?.();
  edb?.drop();
});

beforeEach(async () => {
  vi.unstubAllEnvs();
  vi.stubEnv('BOOKING_OTP_SECRET', 'test-secret');
  await prisma.otpCode.deleteMany({});
  await prisma.whatsAppTemplate.deleteMany({});
});

async function approvedTemplate(status = 'APPROVED', id = shopId) {
  await prisma.whatsAppTemplate.create({
    data: { shopId: id, name: 'codigo_reserva_a', category: 'AUTHENTICATION', bodyText: 'x', purpose: 'booking_otp', status },
  });
}

async function shopRow(id = shopId) {
  return prisma.shop.findUniqueOrThrow({
    where: { id },
    select: { id: true, whatsappProvider: true, whatsappEnabled: true, metaPhoneNumberId: true },
  });
}

/** Emite un código y devuelve el que «recibiría» el paciente. */
async function issue(id = shopId): Promise<string> {
  let sent = '';
  const r = await issueBookingOtp(prisma, { shopId: id, phone: PHONE }, async (code) => {
    sent = code;
    return { success: true };
  });
  expect(r).toEqual({ ok: true });
  return sent;
}

describe('canVerifyBookings', () => {
  it('sí con clínica META completa, plantilla aprobada y secreto', async () => {
    await approvedTemplate();
    expect(await canVerifyBookings(prisma, await shopRow())).toBe(true);
  });

  it('no con la plantilla pendiente', async () => {
    await approvedTemplate('PENDING');
    expect(await canVerifyBookings(prisma, await shopRow())).toBe(false);
  });

  it('no sin número de Meta, con Twilio o con WhatsApp desactivado', async () => {
    await approvedTemplate();
    const s = await shopRow();
    expect(await canVerifyBookings(prisma, { ...s, metaPhoneNumberId: null })).toBe(false);
    expect(await canVerifyBookings(prisma, { ...s, whatsappProvider: 'TWILIO' })).toBe(false);
    expect(await canVerifyBookings(prisma, { ...s, whatsappEnabled: false })).toBe(false);
  });

  it('no sin secreto', async () => {
    await approvedTemplate();
    vi.stubEnv('BOOKING_OTP_SECRET', '');
    expect(await canVerifyBookings(prisma, await shopRow())).toBe(false);
  });
});

describe('issueBookingOtp', () => {
  it('guarda el código cifrado, de reserva, con caducidad de 10 minutos', async () => {
    const code = await issue();
    expect(code).toMatch(/^\d{6}$/);
    const row = await prisma.otpCode.findFirstOrThrow({ where: { shopId } });
    expect(row.purpose).toBe('booking');
    expect(row.phoneNumber).toBe(PHONE);
    expect(row.code).not.toBe(code);
    expect(row.code).toHaveLength(64);
    const minutes = (row.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9);
    expect(minutes).toBeLessThanOrEqual(10);
  });

  it('el cuarto envío en 10 minutos se rechaza sin enviar; otra clínica no se ve afectada', async () => {
    await issue();
    await issue();
    await issue();
    const send = vi.fn().mockResolvedValue({ success: true });
    expect(await issueBookingOtp(prisma, { shopId, phone: PHONE }, send)).toEqual({ ok: false, reason: 'rate_limited' });
    expect(send).not.toHaveBeenCalled();
    await issue(otherShopId);
  });

  it('con el tope por clínica alcanzado no envía a nadie más', async () => {
    const recent = new Date(Date.now() - 30 * 60_000);
    await prisma.otpCode.createMany({
      data: Array.from({ length: 30 }, (_, i) => ({
        shopId, purpose: 'booking', phoneNumber: `3460000${String(i).padStart(4, '0')}`, code: 'x',
        createdAt: recent, expiresAt: new Date(Date.now() + 60_000),
      })),
    });
    const send = vi.fn().mockResolvedValue({ success: true });
    expect(await issueBookingOtp(prisma, { shopId, phone: PHONE }, send)).toEqual({ ok: false, reason: 'shop_limited' });
    expect(send).not.toHaveBeenCalled();
    // Otra clínica sigue pudiendo enviar.
    await issue(otherShopId);
  });

  it('el tope diario por clínica también cuenta los códigos de horas anteriores', async () => {
    const earlier = new Date(Date.now() - 5 * 3600_000);
    await prisma.otpCode.createMany({
      data: Array.from({ length: 150 }, (_, i) => ({
        shopId, purpose: 'booking', phoneNumber: `3461000${String(i).padStart(4, '0')}`, code: 'x',
        createdAt: earlier, expiresAt: earlier,
      })),
    });
    const send = vi.fn().mockResolvedValue({ success: true });
    expect(await issueBookingOtp(prisma, { shopId, phone: PHONE }, send)).toEqual({ ok: false, reason: 'shop_limited' });
  });

  it('si el envío falla, el código no queda guardado', async () => {
    const r = await issueBookingOtp(prisma, { shopId, phone: PHONE }, async () => ({ success: false }));
    expect(r).toEqual({ ok: false, reason: 'send_failed' });
    expect(await prisma.otpCode.count({ where: { shopId } })).toBe(0);
  });
});

describe('verifyBookingOtp', () => {
  it('con el código correcto devuelve un justificante válido y marca el código', async () => {
    const code = await issue();
    const r = await verifyBookingOtp(prisma, { shopId, phone: PHONE, code });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(verifyBookingProof(r.proof, { shopId, phone: PHONE }, 'test-secret')).toBe(true);
    const minutes = (r.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(29);
    expect(minutes).toBeLessThanOrEqual(30);
    const row = await prisma.otpCode.findFirstOrThrow({ where: { shopId } });
    expect(row.verifiedAt).not.toBeNull();
  });

  it('un código incorrecto es inválido; tras 5 fallos ni el correcto vale', async () => {
    const code = await issue();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      expect(await verifyBookingOtp(prisma, { shopId, phone: PHONE, code: wrong })).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(await verifyBookingOtp(prisma, { shopId, phone: PHONE, code })).toEqual({ ok: false, reason: 'too_many_attempts' });
  });

  it('intentos simultáneos no pasan de 5', async () => {
    const code = await issue();
    const wrong = code === '000000' ? '111111' : '000000';
    await Promise.all(Array.from({ length: 10 }, () => verifyBookingOtp(prisma, { shopId, phone: PHONE, code: wrong })));
    const row = await prisma.otpCode.findFirstOrThrow({ where: { shopId } });
    expect(row.attempts).toBeLessThanOrEqual(5);
  });

  it('un código caducado no vale', async () => {
    const code = await issue();
    const later = new Date(Date.now() + 11 * 60_000);
    expect(await verifyBookingOtp(prisma, { shopId, phone: PHONE, code }, later)).toEqual({ ok: false, reason: 'expired' });
  });

  it('al reenviar, solo vale el último código', async () => {
    const first = await issue();
    let second = await issue();
    while (second === first) second = await issue();
    expect(await verifyBookingOtp(prisma, { shopId, phone: PHONE, code: first })).toEqual({ ok: false, reason: 'invalid' });
    expect((await verifyBookingOtp(prisma, { shopId, phone: PHONE, code: second })).ok).toBe(true);
  });

  it('un código ya usado no vale otra vez', async () => {
    const code = await issue();
    expect((await verifyBookingOtp(prisma, { shopId, phone: PHONE, code })).ok).toBe(true);
    expect(await verifyBookingOtp(prisma, { shopId, phone: PHONE, code })).toEqual({ ok: false, reason: 'invalid' });
  });

  it('el código de una clínica no vale en otra', async () => {
    const code = await issue();
    expect(await verifyBookingOtp(prisma, { shopId: otherShopId, phone: PHONE, code })).toEqual({ ok: false, reason: 'invalid' });
  });
});
