/** Justificante de verificación de la reserva online: firmado, ligado a clínica y teléfono, con caducidad. */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { signBookingProof, verifyBookingProof, bookingOtpSecret } from '@/lib/public-booking/otp';

const SECRET = 'test-secret';
const NOW = 1_800_000_000_000;
const base = { shopId: 'shop_1', phone: '+34612345678', exp: NOW + 60_000 };

afterEach(() => vi.unstubAllEnvs());

describe('justificante de verificación', () => {
  it('vale para la misma clínica y teléfono antes de caducar', () => {
    const proof = signBookingProof(base, SECRET);
    expect(verifyBookingProof(proof, { shopId: 'shop_1', phone: '+34612345678' }, SECRET, NOW)).toBe(true);
  });

  it('no vale para otra clínica', () => {
    const proof = signBookingProof(base, SECRET);
    expect(verifyBookingProof(proof, { shopId: 'shop_2', phone: '+34612345678' }, SECRET, NOW)).toBe(false);
  });

  it('no vale para otro teléfono', () => {
    const proof = signBookingProof(base, SECRET);
    expect(verifyBookingProof(proof, { shopId: 'shop_1', phone: '+34600000000' }, SECRET, NOW)).toBe(false);
  });

  it('no vale caducado', () => {
    const proof = signBookingProof(base, SECRET);
    expect(verifyBookingProof(proof, { shopId: 'shop_1', phone: '+34612345678' }, SECRET, NOW + 61_000)).toBe(false);
  });

  it('no vale con la firma alterada ni con otro secreto', () => {
    const proof = signBookingProof(base, SECRET);
    const last = proof.slice(-1);
    const tampered = proof.slice(0, -1) + (last === 'A' ? 'B' : 'A');
    expect(verifyBookingProof(tampered, { shopId: 'shop_1', phone: '+34612345678' }, SECRET, NOW)).toBe(false);
    expect(verifyBookingProof(proof, { shopId: 'shop_1', phone: '+34612345678' }, 'otro', NOW)).toBe(false);
  });

  it('una cadena mal formada se rechaza sin lanzar', () => {
    for (const bad of ['', 'sin-punto', 'a.b', '..', '%%%.%%%']) {
      expect(verifyBookingProof(bad, { shopId: 'shop_1', phone: '+34612345678' }, SECRET, NOW)).toBe(false);
    }
  });

  it('sin BOOKING_OTP_SECRET no hay secreto', () => {
    vi.stubEnv('BOOKING_OTP_SECRET', '');
    expect(bookingOtpSecret()).toBeNull();
    vi.stubEnv('BOOKING_OTP_SECRET', 'x'.repeat(32));
    expect(bookingOtpSecret()).toBe('x'.repeat(32));
  });
});
