import { describe, it, expect } from 'vitest';
import {
  invitationStatus,
  invitationMessage,
  invitationUrl,
  whatsappClickToChatUrl,
  roleLabel,
} from '@/lib/team/invitation-shared';

const now = new Date('2026-12-20T12:00:00Z');

describe('invitationStatus', () => {
  it('pendiente mientras no caduca', () => {
    expect(invitationStatus({ isUsed: false, expiresAt: new Date('2026-12-21T00:00:00Z') }, now)).toBe('pending');
  });
  it('caducada al pasar la fecha o sin fecha', () => {
    expect(invitationStatus({ isUsed: false, expiresAt: new Date('2026-12-20T11:59:59Z') }, now)).toBe('expired');
    expect(invitationStatus({ isUsed: false, expiresAt: null }, now)).toBe('expired');
  });
  it('aceptada y anulada mandan sobre la fecha', () => {
    expect(invitationStatus({ isUsed: true, expiresAt: new Date('2027-01-01') }, now)).toBe('accepted');
    expect(invitationStatus({ isUsed: false, revokedAt: now, expiresAt: new Date('2027-01-01') }, now)).toBe('revoked');
  });
});

describe('mensaje y enlaces', () => {
  it('el enlace va a /invitacion/<código>', () => {
    expect(invitationUrl('https://app.iaeva.com/', 'abc_-1')).toBe('https://app.iaeva.com/invitacion/abc_-1');
  });

  it('el mensaje saluda por el nombre de pila, nombra clínica, rol, enlace y caducidad', () => {
    const t = invitationMessage({ name: 'Carlos Rodríguez', shopName: 'Clínica Sonrisas', role: 'TEAM_LEADER', url: 'https://x/i/1' });
    expect(t).toContain('Hola, Carlos.');
    expect(t).toContain('Clínica Sonrisas');
    expect(t).toContain('líder de equipo');
    expect(t).toContain('https://x/i/1');
    expect(t).toContain('72 horas');
    expect(t).not.toMatch(/hueco/i);
  });

  it('wa.me con número usa solo dígitos; sin número deja elegir contacto', () => {
    expect(whatsappClickToChatUrl('+52 1 55 1234 5678', 'hola y adiós')).toBe('https://wa.me/5215512345678?text=hola%20y%20adi%C3%B3s');
    expect(whatsappClickToChatUrl(null, 'x')).toBe('https://wa.me/?text=x');
  });

  it('etiquetas de rol', () => {
    expect(roleLabel('ORG_ADMIN')).toBe('Administrador');
    expect(roleLabel('PROFESSIONAL')).toBe('Profesional');
  });
});
