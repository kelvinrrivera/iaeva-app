import { describe, expect, it } from 'vitest';
import { nextActivationStep, type ActivationStep } from '@/lib/trial/activation';

const H = 3_600_000;
const start = new Date('2026-12-20T10:00:00Z');
const end = new Date(start.getTime() + 14 * 24 * H);
const base = (over: Partial<Parameters<typeof nextActivationStep>[0]> = {}) => ({
  trialStartedAt: start, trialEnd: end, whatsappEnabled: false, serviceCount: 0, aiBookings: 0,
  sent: new Set<ActivationStep>(), ...over,
});
const at = (h: number) => new Date(start.getTime() + h * H);

describe('nextActivationStep', () => {
  it('día 0 → welcome', () => {
    expect(nextActivationStep(base(), at(0.1))).toBe('welcome');
  });

  it('30 h sin WhatsApp y welcome enviado → connect_whatsapp', () => {
    expect(nextActivationStep(base({ sent: new Set(['welcome']) }), at(30))).toBe('connect_whatsapp');
  });

  it('antes de 24 h no pide WhatsApp', () => {
    expect(nextActivationStep(base({ sent: new Set(['welcome']) }), at(20))).toBeNull();
  });

  it('con WhatsApp y 0 servicios tras 24 h → add_services', () => {
    expect(nextActivationStep(base({ whatsappEnabled: true, sent: new Set(['welcome']) }), at(30))).toBe('add_services');
  });

  it('primera cita de la IA → first_booking', () => {
    const s = base({ whatsappEnabled: true, serviceCount: 3, aiBookings: 1, sent: new Set(['welcome']) });
    expect(nextActivationStep(s, at(50))).toBe('first_booking');
  });

  it('36 h antes del fin → renewal_notice aunque falten otros pasos', () => {
    expect(nextActivationStep(base(), new Date(end.getTime() - 36 * H))).toBe('renewal_notice');
  });

  it('fuera de la ventana 48–24 h no manda la renovación', () => {
    const s = base({ sent: new Set(['welcome', 'connect_whatsapp', 'add_services']) });
    expect(nextActivationStep(s, new Date(end.getTime() - 60 * H))).toBeNull();
    expect(nextActivationStep(s, new Date(end.getTime() - 12 * H))).toBeNull();
  });

  it('nunca repite un paso', () => {
    const all = new Set<ActivationStep>(['welcome', 'connect_whatsapp', 'add_services', 'first_booking', 'renewal_notice']);
    expect(nextActivationStep(base({ aiBookings: 2, sent: all }), new Date(end.getTime() - 36 * H))).toBeNull();
  });

  it('sin trialEnd → null', () => {
    expect(nextActivationStep(base({ trialEnd: null }), at(1))).toBeNull();
  });

  it('prueba ya terminada → null', () => {
    expect(nextActivationStep(base(), new Date(end.getTime() + H))).toBeNull();
  });
});

import { trialActivationContent } from '@/lib/email';
import { violatesClaims } from '@/lib/prospecting/compose';

describe('trialActivationContent', () => {
  it('el aviso de renovación dice importe, fecha de cobro y dónde cancelar', () => {
    const c = trialActivationContent({ shopName: 'Clínica Sol', step: 'renewal_notice', word: 'cita', renewal: { amount: '39,00 USD', chargeDate: '3 de enero' } });
    const all = c.paragraphs.join(' ');
    expect(all).toContain('39,00 USD');
    expect(all).toContain('3 de enero');
    expect(c.cta.href).toBe('https://app.iaeva.com/dashboard/billing');
  });

  it('todos los pasos cumplen las reglas de copy y usan la palabra del país', () => {
    for (const step of ['welcome', 'connect_whatsapp', 'add_services', 'first_booking', 'renewal_notice'] as const) {
      const c = trialActivationContent({ shopName: 'Clínica Sol', step, word: 'turno', renewal: { amount: '39,00 USD', chargeDate: '3 de enero' } });
      const all = [c.subject, ...c.paragraphs].join(' ');
      expect(violatesClaims(all), step).toBeNull();
      expect(all, step).not.toMatch(/\bcitas?\b/);
    }
  });
});
