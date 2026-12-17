/**
 * E2E-L2 — «Configura tu IAEVA 0/5» aparecía con todo configurado: la lista se pintaba
 * antes de que llegaran los datos, y sin datos todos los pasos salían sin hacer.
 */
import { describe, it, expect } from 'vitest';
import { onboardingChecklist } from '@/lib/dashboard/onboarding';

describe('onboardingChecklist', () => {
  it('sin datos todavía no hay lista (ni un 0/5 falso)', () => {
    expect(onboardingChecklist(null, null)).toBeNull();
    expect(onboardingChecklist({ servicesCount: 3 }, null)).toBeNull();
    expect(onboardingChecklist(null, { shopType: 'DENTAL_CLINIC' })).toBeNull();
  });

  it('una respuesta de error no cuenta como datos', () => {
    expect(onboardingChecklist({ error: 'x' }, { shopType: 'DENTAL_CLINIC' })).toBeNull();
  });

  it('cuenta lo configurado', () => {
    const r = onboardingChecklist(
      { servicesCount: 4, hoursConfigured: true, chatbotEverUsed: false },
      { shopType: 'DENTAL_CLINIC', whatsappEnabled: true },
    )!;
    expect(r.completed).toBe(4);
    expect(r.steps).toHaveLength(5);
    expect(r.allDone).toBe(false);
  });
});
