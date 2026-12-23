/**
 * El inicio de sesión por código no debe tocar los códigos de la reserva online, que viven
 * en la misma tabla: ni contarlos para su límite, ni sumarles intentos, ni borrarlos.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const otpCode = {
  deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  count: vi.fn().mockResolvedValue(0),
  create: vi.fn().mockResolvedValue({}),
  findFirst: vi.fn().mockResolvedValue(null),
  updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  update: vi.fn().mockResolvedValue({}),
};
vi.mock('@/lib/database', () => ({ db: { otpCode } }));
vi.mock('twilio', () => ({
  default: () => ({ messages: { create: vi.fn().mockResolvedValue({ sid: 'SM1' }) } }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC_test');
  vi.stubEnv('TWILIO_AUTH_TOKEN', 'token');
  vi.stubEnv('TWILIO_WHATSAPP_NUMBER', '+10000000000');
});

describe('login por código: solo códigos de inicio de sesión', () => {
  it('al enviar, limpia, cuenta y crea solo con purpose login', async () => {
    vi.resetModules();
    const { sendWhatsAppOtp } = await import('@/lib/auth/whatsapp-otp');
    const res = await sendWhatsAppOtp('+34612345678');
    expect(res.success).toBe(true);
    expect(otpCode.deleteMany.mock.calls[0][0].where.purpose).toBe('login');
    expect(otpCode.count.mock.calls[0][0].where.purpose).toBe('login');
    expect(otpCode.create.mock.calls[0][0].data.purpose).toBe('login');
  });

  it('al verificar, busca y suma intentos solo en códigos de login', async () => {
    vi.resetModules();
    const { verifyWhatsAppOtp } = await import('@/lib/auth/whatsapp-otp');
    const res = await verifyWhatsAppOtp('+34612345678', '000000');
    expect(res.success).toBe(false);
    expect(otpCode.findFirst.mock.calls[0][0].where.purpose).toBe('login');
    expect(otpCode.updateMany.mock.calls[0][0].where.purpose).toBe('login');
  });
});
