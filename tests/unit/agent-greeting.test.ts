/**
 * Saludo del asistente (2026-12-18). El saludo estaba fijo: «Puedo agendarte una cita,
 * decirte precios o nuestra ubicación». Una clínica sin dirección ofrecía algo que luego no
 * sabía dar, y una personalidad con su propio saludo (el WhatsApp de ventas de IAEVA)
 * quedaba tapada por la frase fija.
 */
import { describe, it, expect } from 'vitest';
import { buildSystemPrompt } from '@/lib/whatsapp/agent/system-prompt';
import type { BuiltContext } from '@/lib/whatsapp/agent/context-builder';

const ctx = (over: Partial<BuiltContext> = {}): BuiltContext => ({
  shopName: 'Clínica Prueba',
  currency: 'EUR',
  shopAddress: null,
  shopTimezone: 'Europe/Madrid',
  shopCountry: 'ES',
  personality: '',
  jerga: '',
  modelId: null,
  nowIso: '2026-12-18T10:00:00+01:00',
  nowLabel: 'viernes 18 de diciembre de 2026, 10:00',
  todayDate: '2026-12-18',
  services: [],
  hours: [],
  todayHours: null,
  professionals: [],
  clientId: null,
  clientName: 'Ana',
  clientPreferredLocale: null,
  clientPreferredAddress: null,
  isReturning: false,
  visitCount: 0,
  lastService: null,
  lastVisitDate: null,
  preferences: null,
  notes: null,
  upcomingAppointments: [],
  recentlySentReminder: null,
  faqs: [],
  history: [],
  ...over,
});

describe('saludo del asistente', () => {
  it('sin dirección no ofrece la ubicación', () => {
    expect(buildSystemPrompt(ctx())).not.toContain('nuestra ubicación');
  });

  it('con dirección sí la ofrece', () => {
    expect(buildSystemPrompt(ctx({ shopAddress: 'Calle Mayor 1, Madrid' }))).toContain('nuestra ubicación');
  });

  it('si la personalidad trae su propio saludo, manda ese', () => {
    const p = buildSystemPrompt(ctx({ personality: 'SALUDO: Hola, soy IAEVA. ¿Qué tipo de clínica tienes?' }));
    expect(p).toMatch(/PERSONALIDAD Y TONO[\s\S]*define un saludo[\s\S]*usa ese/);
  });
});
