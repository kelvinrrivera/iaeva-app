/**
 * Foto del estado de WhatsApp para la página «Estado de WhatsApp».
 *
 * Los datos de entrada son las respuestas REALES de Meta del 2026-12-12 para el número de
 * prueba de la app IAEVA (una app que no es BSP). Lo que se fija:
 *
 *  - cada valor técnico de Meta se traduce a algo que una clínica entiende;
 *  - el pago se deduce del error 141006, porque `primary_funding_id` no se puede pedir;
 *  - una parte que no se pudo leer queda como `null` y en `errors`, nunca como «todo bien».
 */

import { describe, it, expect } from 'vitest';
import { buildStatusSnapshot } from '@/lib/whatsapp/status-snapshot';

const APP_ID = '1650930449325755';

const phone = {
  id: '271291256073290',
  display_phone_number: '+1 555-606-9529',
  verified_name: 'Test Number',
  name_status: 'APPROVED',
  quality_rating: 'GREEN',
  status: 'CONNECTED',
  platform_type: 'CLOUD_API',
  throughput: { level: 'STANDARD' },
  account_mode: 'LIVE',
  code_verification_status: 'NOT_VERIFIED',
  whatsapp_business_manager_messaging_limit: 'TIER_2K',
  is_official_business_account: false,
  search_visibility: 'NON_VISIBLE',
  health_status: {
    can_send_message: 'BLOCKED',
    entities: [
      { entity_type: 'PHONE_NUMBER', id: '271291256073290', can_send_message: 'AVAILABLE' },
      {
        entity_type: 'WABA', id: '307196095802320', can_send_message: 'BLOCKED',
        errors: [{
          error_code: 141006,
          error_description: 'There is an error with the payment method.',
          possible_solution: 'Please add a new payment method to the account.',
        }],
      },
    ],
  },
};

const waba = {
  id: '307196095802320',
  name: 'Test WhatsApp Business Account',
  business_verification_status: 'verified',
  account_review_status: 'APPROVED',
  status: 'ACTIVE',
  owner_business_info: { name: 'Kelvin Rivera', id: '466344547128628' },
  health_status: {
    can_send_message: 'BLOCKED',
    entities: [{
      entity_type: 'WABA', id: '307196095802320', can_send_message: 'BLOCKED',
      errors: [{ error_code: 141006, error_description: 'payment' }],
    }],
  },
};

const apps = [
  { whatsapp_business_api_data: { id: APP_ID, name: 'IAEVA' } },
  { whatsapp_business_api_data: { id: '1599970834652215', name: 'DomiCita' } },
];

const NOW = new Date('2026-12-12T22:30:00Z');

describe('buildStatusSnapshot', () => {
  const snap = buildStatusSnapshot({ phone, waba, apps, appId: APP_ID, now: NOW });

  it('describe el número en términos de la clínica', () => {
    expect(snap.phone).toMatchObject({
      displayNumber: '+1 555-606-9529',
      displayName: 'Test Number',
      nameApproved: true,
      quality: 'high',
      connected: true,
      mode: 'cloud_api',
      dailyConversationLimit: 2000,
      officialBusinessAccount: false,
    });
  });

  it('el número puede enviar aunque el agregado diga bloqueado por la cuenta', () => {
    expect(snap.phone?.canSend).toBe('available');
  });

  it('describe la cuenta y deduce el problema de pago del error 141006', () => {
    expect(snap.account).toMatchObject({
      name: 'Test WhatsApp Business Account',
      ownerBusiness: 'Kelvin Rivera',
      businessVerified: true,
      reviewApproved: true,
      active: true,
      paymentProblem: true,
      canSend: 'blocked',
    });
    expect(snap.account?.problems[0]).toMatchObject({ code: 141006 });
  });

  it('dice qué apps reciben el webhook y si la nuestra es una', () => {
    expect(snap.webhook).toEqual({ ourAppSubscribed: true, otherApps: ['DomiCita'] });
  });

  it('fecha la foto', () => {
    expect(snap.checkedAt).toBe(NOW.toISOString());
    expect(snap.errors).toEqual([]);
  });
});

describe('buildStatusSnapshot — partes sin leer', () => {
  it('una parte que falló queda en null y en errors, no como si estuviera bien', () => {
    const snap = buildStatusSnapshot({
      phone, waba: null, apps: null, appId: APP_ID, now: NOW,
      errors: ['account', 'webhook'],
    });
    expect(snap.account).toBeNull();
    expect(snap.webhook.ourAppSubscribed).toBeNull();
    expect(snap.errors).toEqual(['account', 'webhook']);
  });

  it('traduce los demás niveles de calidad y de límite', () => {
    const low = buildStatusSnapshot({
      phone: { ...phone, quality_rating: 'RED', whatsapp_business_manager_messaging_limit: 'TIER_UNLIMITED' },
      waba, apps, appId: APP_ID, now: NOW,
    });
    expect(low.phone?.quality).toBe('low');
    expect(low.phone?.dailyConversationLimit).toBe('unlimited');

    const unknown = buildStatusSnapshot({
      phone: { ...phone, quality_rating: 'UNKNOWN', whatsapp_business_manager_messaging_limit: undefined },
      waba, apps, appId: APP_ID, now: NOW,
    });
    expect(unknown.phone?.quality).toBe('unknown');
    expect(unknown.phone?.dailyConversationLimit).toBeNull();
  });

  it('un número en coexistencia y pendiente se reconoce', () => {
    const coex = buildStatusSnapshot({
      phone: { ...phone, platform_type: 'NOT_APPLICABLE', status: 'PENDING' },
      waba, apps, appId: APP_ID, now: NOW, coexistence: true,
    });
    expect(coex.phone?.mode).toBe('coexistence');
    expect(coex.phone?.connected).toBe(false);
  });
});
