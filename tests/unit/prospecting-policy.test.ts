import { describe, expect, it } from 'vitest';
import {
  budgetExhausted, dailySendCap, isColdEmailCountry, isGenericBusinessEmail, isSuppressed,
  MIN_SCORE, nextSendAt, scoreClinic, SEQUENCE_DAYS, shouldAutoPause,
} from '@/lib/prospecting/policy';

describe('isGenericBusinessEmail', () => {
  it('acepta buzones genéricos de la clínica, sin importar mayúsculas', () => {
    expect(isGenericBusinessEmail('Info@Clinica.mx')).toBe(true);
    expect(isGenericBusinessEmail('citas@dental.com.co')).toBe(true);
    expect(isGenericBusinessEmail('recepción@dental.cl')).toBe(true);
  });
  it('rechaza emails de personas y basura', () => {
    expect(isGenericBusinessEmail('dr.perez@clinica.mx')).toBe(false);
    expect(isGenericBusinessEmail('info@')).toBe(false);
    expect(isGenericBusinessEmail('sin-arroba')).toBe(false);
  });
});

describe('isColdEmailCountry', () => {
  it('España nunca, aunque esté en la lista', () => {
    expect(isColdEmailCountry('ES', ['ES', 'MX'])).toBe(false);
  });
  it('solo países activados', () => {
    expect(isColdEmailCountry('MX', ['MX'])).toBe(true);
    expect(isColdEmailCountry('CO', ['MX'])).toBe(false);
  });
});

describe('scoreClinic', () => {
  it('suma WhatsApp sin reserva, volumen de reseñas y señales de dolor', () => {
    expect(scoreClinic({ hasWhatsappLink: true, hasOnlineBooking: false, reviewCount: 200, rating: 4.6, painSignals: 2 })).toBe(80);
  });
  it('resta por valoración baja y limita las señales de dolor a +30', () => {
    expect(scoreClinic({ hasWhatsappLink: false, hasOnlineBooking: true, reviewCount: 10, rating: 2.5, painSignals: 9 })).toBe(10);
  });
  it('el umbral es 30', () => expect(MIN_SCORE).toBe(30));
});

describe('isSuppressed', () => {
  const s = { emails: new Set(['info@a.mx']), emailDomains: new Set(['b.mx']), webDomains: new Set(['c.mx']) };
  it('suprime por email, por dominio del email o por dominio web aunque cambie el email', () => {
    expect(isSuppressed({ email: 'info@a.mx' }, s)).toBe(true);
    expect(isSuppressed({ email: 'citas@b.mx' }, s)).toBe(true);
    expect(isSuppressed({ email: 'contacto@nuevo.mx', webDomain: 'c.mx' }, s)).toBe(true);
    expect(isSuppressed({ email: 'contacto@libre.mx', webDomain: 'libre.mx' }, s)).toBe(false);
  });
});

describe('dailySendCap', () => {
  it('arranca en 20 y sube 5 al día hasta 150', () => {
    expect(dailySendCap(0)).toBe(20);
    expect(dailySendCap(10)).toBe(70);
    expect(dailySendCap(40)).toBe(150);
  });
});

describe('shouldAutoPause', () => {
  it('no evalúa con menos de 50 envíos', () => {
    expect(shouldAutoPause({ sent: 49, bounced: 10, complained: 0 }).pause).toBe(false);
  });
  it('pausa por rebotes por encima del 3 %', () => {
    expect(shouldAutoPause({ sent: 100, bounced: 4, complained: 0 })).toEqual({ pause: true, reason: 'bounces' });
    expect(shouldAutoPause({ sent: 100, bounced: 3, complained: 0 }).pause).toBe(false);
  });
  it('pausa por quejas por encima del 0,1 %', () => {
    expect(shouldAutoPause({ sent: 2000, bounced: 0, complained: 3 })).toEqual({ pause: true, reason: 'complaints' });
  });
});

describe('secuencia', () => {
  const d = new Date('2026-12-20T15:00:00Z');
  it('días 0, 3 y 10', () => expect(SEQUENCE_DAYS).toEqual([0, 3, 10]));
  it('el siguiente envío respeta la separación y termina tras el tercero', () => {
    expect(nextSendAt(1, d)?.toISOString()).toBe('2026-12-23T15:00:00.000Z');
    expect(nextSendAt(2, d)?.toISOString()).toBe('2026-12-27T15:00:00.000Z');
    expect(nextSendAt(3, d)).toBeNull();
  });
});

describe('budgetExhausted', () => {
  it('se agota al llegar al tope', () => {
    expect(budgetExhausted(99.99, 100)).toBe(false);
    expect(budgetExhausted(100, 100)).toBe(true);
  });
});
