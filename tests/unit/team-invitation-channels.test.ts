import { describe, it, expect } from 'vitest';
import { computeChannelAvailability, isEmailDeliveryConfigured, generateInvitationCode } from '@/lib/team/invitation-service';

const all = { whatsappConnected: true, templateApproved: true, emailConfigured: true };

describe('computeChannelAvailability', () => {
  it('el enlace y el WhatsApp del administrador están siempre disponibles', () => {
    const c = computeChannelAvailability({}, { whatsappConnected: false, templateApproved: false, emailConfigured: false });
    expect(c.link.available).toBe(true);
    expect(c.whatsapp_manual.available).toBe(true);
    expect(c.whatsapp_auto.available).toBe(false);
    expect(c.email.available).toBe(false);
  });

  it('el envío automático explica qué falta, en orden', () => {
    expect(computeChannelAvailability({ phone: '1' }, { ...all, whatsappConnected: false }).whatsapp_auto.reason).toMatch(/Conecta el WhatsApp/);
    expect(computeChannelAvailability({ phone: '1' }, { ...all, templateApproved: false }).whatsapp_auto.reason).toMatch(/aprobación por Meta/);
    expect(computeChannelAvailability({}, all).whatsapp_auto.reason).toMatch(/teléfono/);
    expect(computeChannelAvailability({ phone: '1' }, all).whatsapp_auto.available).toBe(true);
  });

  it('el email necesita la configuración de IAEVA y la dirección de la persona', () => {
    expect(computeChannelAvailability({ email: 'a@b.c' }, { ...all, emailConfigured: false }).email.reason).toMatch(/no está activado/);
    expect(computeChannelAvailability({}, all).email.reason).toMatch(/email de la persona/);
    expect(computeChannelAvailability({ email: 'a@b.c' }, all).email.available).toBe(true);
  });
});

describe('isEmailDeliveryConfigured', () => {
  it('exige clave y remitente', () => {
    expect(isEmailDeliveryConfigured({ RESEND_API_KEY: 'k' } as any)).toBe(false);
    expect(isEmailDeliveryConfigured({ RESEND_API_KEY: 'k', TRANSACTIONAL_EMAIL_FROM: 'IAEVA <a@b.c>' } as any)).toBe(true);
  });
});

describe('generateInvitationCode', () => {
  it('genera códigos largos, aptos para URL y distintos', () => {
    const a = generateInvitationCode();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(generateInvitationCode()).not.toBe(a);
  });
});
