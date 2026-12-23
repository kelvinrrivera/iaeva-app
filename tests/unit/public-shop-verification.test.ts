/** `loadPublicShop` dice a la página si la clínica puede verificar por WhatsApp, sin exponer su configuración. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadPublicShop } from '@/lib/public-booking/shop';

afterEach(() => vi.unstubAllEnvs());

function fakeDb(template: object | null, overrides: Record<string, unknown> = {}) {
  return {
    shop: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'shop_1', name: 'Clínica Demo', description: null, address: null, logoUrl: null, website: null,
        country: 'ES', timezone: 'Europe/Madrid', currency: 'EUR',
        bookingSlug: 'demo', bookingPageEnabled: true, bookingAccentColor: null,
        bookingMinNoticeMinutes: 60, bookingHorizonDays: 30,
        subscriptionStatus: 'ACTIVE', whatsappEnabled: true, whatsappPhoneNumber: '+34 600 000 000',
        whatsappProvider: 'META', metaPhoneNumberId: 'PNID_1',
        services: [], professionals: [],
        ...overrides,
      }),
    },
    whatsAppTemplate: { findFirst: vi.fn().mockResolvedValue(template) },
  } as any;
}

describe('loadPublicShop — verificationEnabled', () => {
  it('es verdadero con plantilla aprobada y secreto', async () => {
    vi.stubEnv('BOOKING_OTP_SECRET', 'test-secret');
    const shop = await loadPublicShop(fakeDb({ name: 'codigo_reserva_demo', language: 'es' }), 'demo');
    expect(shop?.verificationEnabled).toBe(true);
    expect(shop).not.toHaveProperty('metaPhoneNumberId');
    expect(shop).not.toHaveProperty('whatsappProvider');
  });

  it('es falso sin plantilla aprobada', async () => {
    vi.stubEnv('BOOKING_OTP_SECRET', 'test-secret');
    const shop = await loadPublicShop(fakeDb(null), 'demo');
    expect(shop?.verificationEnabled).toBe(false);
  });
});
