import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * Id ficticio de app de Meta, fijado **antes** de los imports.
 *
 * `vi.hoisted` se eleva por encima de los `import`, que es lo que hace falta: el módulo
 * bajo prueba lee `META_APP_ID` al cargarse, así que un `stubEnv` después del import
 * llegaría tarde.
 *
 * El valor es inventado a propósito. Antes el test usaba
 * `process.env.META_APP_ID || '1599970834652215'` —el mismo id cableado que tenía el
 * módulo (DEF-047)— y un test que reproduce el valor por defecto del código no puede
 * detectar que ese valor por defecto está mal.
 */
const META_APP_ID = vi.hoisted(() => {
  process.env.META_APP_ID = '000000000000000';
  return '000000000000000';
});

vi.mock('@/lib/database', () => ({
  db: { shop: { findUnique: vi.fn() } },
}));
vi.mock('@/lib/whatsapp/meta-graph', () => ({
  getPhoneNumberStatus: vi.fn(),
  getWabaInfo: vi.fn(),
  getSubscribedApps: vi.fn(),
  verifyToken: vi.fn(),
}));

import { runHealthCheck } from '@/lib/whatsapp/health-check';
import { db } from '@/lib/database';
import * as graph from '@/lib/whatsapp/meta-graph';

const mockShop = (overrides: any = {}) => ({
  id: 'S1',
  metaPhoneNumberId: 'P1',
  metaBusinessAccountId: 'WABA1',
  metaAccessToken: 'TOKEN',
  coexistenceMode: false,
  ...overrides,
});



describe('runHealthCheck', () => {
  beforeEach(() => {
    vi.mocked(db.shop.findUnique).mockReset();
    vi.mocked(graph.getPhoneNumberStatus).mockReset();
    vi.mocked(graph.getWabaInfo).mockReset();
    vi.mocked(graph.getSubscribedApps).mockReset();
    vi.mocked(graph.verifyToken).mockReset();
  });

  it('returns ready when all checks pass (Cloud API)', async () => {
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop());
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      id: 'P1',
      display_phone_number: '+1',
      verified_name: 'X',
      status: 'CONNECTED',
      platform_type: 'CLOUD_API',
    });
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      id: 'WABA1',
      name: 'X',
      business_verification_status: 'verified',
      primary_funding_id: 'F1',
      health_status: { can_send_message: 'AVAILABLE' },
    });
    vi.mocked(graph.getSubscribedApps).mockResolvedValue([
      {
        whatsapp_business_api_data: { id: META_APP_ID, name: 'IAEVA' },
        subscribed_fields: ['messages', 'message_template_status_update'],
      },
    ]);

    const result = await runHealthCheck('S1');
    expect(result.ready).toBe(true);
    expect(result.critical).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('returns PHONE_PENDING critical for Coexistence in PENDING', async () => {
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop({ coexistenceMode: true }));
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      id: 'P1', display_phone_number: '+1', verified_name: 'X',
      status: 'PENDING', platform_type: 'NOT_APPLICABLE',
    });
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      id: 'WABA1', name: 'X',
      business_verification_status: 'verified',
      primary_funding_id: 'F1',
      health_status: { can_send_message: 'AVAILABLE' },
    });
    vi.mocked(graph.getSubscribedApps).mockResolvedValue([
      {
        whatsapp_business_api_data: { id: META_APP_ID, name: 'IAEVA' },
        subscribed_fields: ['messages', 'smb_message_echoes', 'message_template_status_update'],
      },
    ]);

    const result = await runHealthCheck('S1');
    expect(result.ready).toBe(false);
    expect(result.critical.map(c => c.code)).toContain('PHONE_PENDING');
  });

  it('returns NO_PAYMENT and NOT_VERIFIED as warnings', async () => {
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop());
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      id: 'P1', display_phone_number: '+1', verified_name: 'X',
      status: 'CONNECTED', platform_type: 'CLOUD_API',
    });
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      id: 'WABA1', name: 'X',
      business_verification_status: 'not_verified',
      primary_funding_id: undefined,
      health_status: { can_send_message: 'BLOCKED', entities: [
        { entity_type: 'WABA', id: 'WABA1', can_send_message: 'BLOCKED', errors: [{ error_code: 141006, error_description: 'payment' }] },
        { entity_type: 'BUSINESS', id: 'B1', can_send_message: 'LIMITED', errors: [{ error_code: 141010, error_description: 'verify' }] },
      ] },
    });
    vi.mocked(graph.getSubscribedApps).mockResolvedValue([
      {
        whatsapp_business_api_data: { id: META_APP_ID, name: 'IAEVA' },
        subscribed_fields: ['messages', 'message_template_status_update'],
      },
    ]);

    const result = await runHealthCheck('S1');
    expect(result.ready).toBe(true); // can receive even if blocked outbound
    expect(result.canSend).toBe(false);
    const codes = result.warnings.map(w => w.code);
    expect(codes).toContain('NO_PAYMENT');
    expect(codes).toContain('NOT_VERIFIED');
  });

  it('un bloqueo que viene solo de la cuenta (pago) no marca el número como bloqueado', async () => {
    // Respuesta real de Meta (2026-12-12) para un número sano en una cuenta sin método de
    // pago: el estado AGREGADO del número dice BLOCKED, pero su propia entidad dice
    // AVAILABLE. Leer solo el agregado desactivaba la clínica entera, cuando Meta sí deja
    // responder a los pacientes; lo único bloqueado son los mensajes que inicia la clínica.
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop());
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      id: 'P1', display_phone_number: '+1 555-606-9529', verified_name: 'Test Number',
      status: 'CONNECTED', platform_type: 'CLOUD_API',
      health_status: { can_send_message: 'BLOCKED', entities: [
        { entity_type: 'PHONE_NUMBER', id: 'P1', can_send_message: 'AVAILABLE' },
        { entity_type: 'WABA', id: 'WABA1', can_send_message: 'BLOCKED',
          errors: [{ error_code: 141006, error_description: 'payment' }] },
        { entity_type: 'BUSINESS', id: 'B1', can_send_message: 'AVAILABLE' },
      ] },
    } as any);
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      id: 'WABA1', name: 'X',
      business_verification_status: 'verified',
      primary_funding_id: undefined,
      health_status: { can_send_message: 'BLOCKED', entities: [
        { entity_type: 'WABA', id: 'WABA1', can_send_message: 'BLOCKED',
          errors: [{ error_code: 141006, error_description: 'payment' }] },
      ] },
    });
    vi.mocked(graph.getSubscribedApps).mockResolvedValue([
      {
        whatsapp_business_api_data: { id: META_APP_ID, name: 'IAEVA' },
        subscribed_fields: ['messages', 'message_template_status_update'],
      },
    ]);

    const result = await runHealthCheck('S1');
    expect(result.critical.map((c) => c.code)).not.toContain('PHONE_BLOCKED');
    expect(result.warnings.map((w) => w.code)).toContain('NO_PAYMENT');
    expect(result.ready).toBe(true);
  });

  it('un número bloqueado de verdad sigue siendo crítico', async () => {
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop());
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      id: 'P1', display_phone_number: '+1', verified_name: 'X',
      status: 'CONNECTED', platform_type: 'CLOUD_API',
      health_status: { can_send_message: 'BLOCKED', entities: [
        { entity_type: 'PHONE_NUMBER', id: 'P1', can_send_message: 'BLOCKED',
          errors: [{ error_code: 131031, error_description: 'account locked' }] },
      ] },
    } as any);
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      id: 'WABA1', name: 'X', business_verification_status: 'verified',
      primary_funding_id: 'F1', health_status: { can_send_message: 'AVAILABLE' },
    });
    vi.mocked(graph.getSubscribedApps).mockResolvedValue([
      { whatsapp_business_api_data: { id: META_APP_ID, name: 'IAEVA' },
        subscribed_fields: ['messages', 'message_template_status_update'] },
    ]);

    const result = await runHealthCheck('S1');
    expect(result.critical.map((c) => c.code)).toContain('PHONE_BLOCKED');
  });

  it('sin desglose por entidades se respeta el estado agregado', async () => {
    // Respuestas antiguas o parciales de Meta: sin `entities` no hay forma de saber de
    // dónde viene el bloqueo, y se mantiene el criterio conservador.
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop());
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      id: 'P1', display_phone_number: '+1', verified_name: 'X',
      status: 'CONNECTED', platform_type: 'CLOUD_API',
      health_status: { can_send_message: 'BLOCKED' },
    } as any);
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      id: 'WABA1', name: 'X', business_verification_status: 'verified',
      primary_funding_id: 'F1', health_status: { can_send_message: 'AVAILABLE' },
    });
    vi.mocked(graph.getSubscribedApps).mockResolvedValue([
      { whatsapp_business_api_data: { id: META_APP_ID, name: 'IAEVA' },
        subscribed_fields: ['messages', 'message_template_status_update'] },
    ]);

    const result = await runHealthCheck('S1');
    expect(result.critical.map((c) => c.code)).toContain('PHONE_BLOCKED');
  });

  it('detecta la falta de pago por el error de salud de la cuenta, sin primary_funding_id', async () => {
    // `primary_funding_id` exige que la app sea de un BSP. Pedirlo hacía fallar la consulta
    // entera de la cuenta, y el bloque se descartaba en silencio: ni pago, ni verificación,
    // ni bloqueo se avisaban nunca (2026-12-12). Meta sí informa del pago como error 141006
    // en el estado de salud, que es lo que se lee ahora.
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop());
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      id: 'P1', display_phone_number: '+1', verified_name: 'X',
      status: 'CONNECTED', platform_type: 'CLOUD_API',
    });
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      id: 'WABA1', name: 'X', business_verification_status: 'verified',
      health_status: { can_send_message: 'BLOCKED', entities: [
        { entity_type: 'WABA', id: 'WABA1', can_send_message: 'BLOCKED',
          errors: [{ error_code: 141006, error_description: 'payment' }] },
      ] },
    } as any);
    vi.mocked(graph.getSubscribedApps).mockResolvedValue([
      { whatsapp_business_api_data: { id: META_APP_ID, name: 'IAEVA' } },
    ] as any);

    const result = await runHealthCheck('S1');
    expect(result.warnings.map((w) => w.code)).toContain('NO_PAYMENT');
    expect(result.warnings.map((w) => w.code)).not.toContain('WABA_BLOCKED');
    expect(result.canSend).toBe(false);
    expect(result.ready).toBe(true);
  });

  it('sin primary_funding_id y sin errores de pago no avisa de pago', async () => {
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop());
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      id: 'P1', display_phone_number: '+1', verified_name: 'X',
      status: 'CONNECTED', platform_type: 'CLOUD_API',
    });
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      id: 'WABA1', name: 'X', business_verification_status: 'verified',
      health_status: { can_send_message: 'AVAILABLE' },
    } as any);
    vi.mocked(graph.getSubscribedApps).mockResolvedValue([
      { whatsapp_business_api_data: { id: META_APP_ID, name: 'IAEVA' } },
    ] as any);

    const result = await runHealthCheck('S1');
    expect(result.warnings).toEqual([]);
    expect(result.canSend).toBe(true);
  });

  it('returns SUBSCRIPTION_LOST recoverable when our app missing', async () => {
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop());
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      id: 'P1', display_phone_number: '+1', verified_name: 'X',
      status: 'CONNECTED', platform_type: 'CLOUD_API',
    });
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      id: 'WABA1', name: 'X',
      business_verification_status: 'verified', primary_funding_id: 'F1',
      health_status: { can_send_message: 'AVAILABLE' },
    });
    vi.mocked(graph.getSubscribedApps).mockResolvedValue([]);

    const result = await runHealthCheck('S1');
    expect(result.recoverable.map(i => i.code)).toContain('SUBSCRIPTION_LOST');
  });

  it('sin campos por cuenta en la respuesta de Meta no da la suscripción por caída', async () => {
    // Respuesta real de Meta (2026-12-12): `/{waba}/subscribed_apps` lista la app pero NO
    // trae `subscribed_fields` — los campos viven en la configuración de webhook de la app,
    // no en la suscripción de la cuenta. Tratar su ausencia como «faltan todos» mostraba
    // «Webhook desconectado» en el panel con el webhook funcionando.
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop());
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      id: 'P1', display_phone_number: '+1', verified_name: 'X',
      status: 'CONNECTED', platform_type: 'CLOUD_API',
    });
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      id: 'WABA1', name: 'X', business_verification_status: 'verified',
      primary_funding_id: 'F1', health_status: { can_send_message: 'AVAILABLE' },
    });
    vi.mocked(graph.getSubscribedApps).mockResolvedValue([
      { whatsapp_business_api_data: { id: META_APP_ID, name: 'IAEVA' } },
    ] as any);

    const result = await runHealthCheck('S1');
    expect(result.recoverable).toEqual([]);
    expect(result.ready).toBe(true);
  });

  it('returns SUBSCRIPTION_FIELDS_INCOMPLETE for Coexistence missing smb_message_echoes', async () => {
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop({ coexistenceMode: true }));
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      id: 'P1', display_phone_number: '+1', verified_name: 'X',
      status: 'CONNECTED', platform_type: 'CLOUD_API',
    });
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      id: 'WABA1', name: 'X',
      business_verification_status: 'verified', primary_funding_id: 'F1',
      health_status: { can_send_message: 'AVAILABLE' },
    });
    vi.mocked(graph.getSubscribedApps).mockResolvedValue([
      {
        whatsapp_business_api_data: { id: META_APP_ID, name: 'IAEVA' },
        subscribed_fields: ['messages'],   // missing smb_message_echoes
      },
    ]);

    const result = await runHealthCheck('S1');
    expect(result.recoverable.map(i => i.code)).toContain('SUBSCRIPTION_FIELDS_INCOMPLETE');
  });

  it('returns TOKEN_INVALID critical when System User token broken', async () => {
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop());
    vi.mocked(graph.verifyToken).mockRejectedValue(new Error('invalid token'));

    const result = await runHealthCheck('S1');
    expect(result.ready).toBe(false);
    expect(result.critical.map(c => c.code)).toContain('TOKEN_INVALID');
  });

  it('returns NO_PHONE_NUMBER when shop has no metaPhoneNumberId', async () => {
    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop({ metaPhoneNumberId: null }));

    const result = await runHealthCheck('S1');
    expect(result.ready).toBe(false);
    expect(result.critical.map(c => c.code)).toContain('NO_PHONE_NUMBER');
  });

  /**
   * DEF-047: sin `META_APP_ID` no se adivina uno.
   *
   * El módulo tenía un id cableado como valor por defecto. Se compara contra las apps
   * suscritas al webhook de la clínica, así que un id ajeno **nunca coincide**: el
   * chequeo informaba `SUBSCRIPTION_LOST` en cada ciclo y el auto-reparador intentaba
   * resuscribir una app que no es la nuestra. Y lo hacía en silencio, con aspecto de
   * estar configurado.
   */
  it('no adivina el app id cuando falta la configuración', async () => {
    vi.stubEnv('META_APP_ID', '');
    vi.stubEnv('NEXT_PUBLIC_APP_ID', '');
    vi.resetModules();

    vi.mocked(db.shop.findUnique).mockResolvedValue(mockShop());
    vi.mocked(graph.verifyToken).mockResolvedValue({ id: 'sysuser' } as never);
    vi.mocked(graph.getPhoneNumberStatus).mockResolvedValue({
      status: 'CONNECTED', health_status: { can_send_message: 'AVAILABLE' },
    } as never);
    vi.mocked(graph.getWabaInfo).mockResolvedValue({
      primary_funding_id: 'FUND1', business_verification_status: 'verified',
      health_status: { can_send_message: 'AVAILABLE' },
    } as never);

    const { runHealthCheck: sinAppId } = await import('@/lib/whatsapp/health-check');
    const result = await sinAppId('S1');

    // No se declara sano, y lo que falta se dice.
    expect(result.ready).toBe(false);
    expect(result.critical.length).toBeGreaterThan(0);
    expect(JSON.stringify(result.critical)).toMatch(/META_APP_ID/);

    // Y **no** se consulta la suscripción: no hay contra qué comparar.
    expect(graph.getSubscribedApps).not.toHaveBeenCalled();

    vi.unstubAllEnvs();
    vi.resetModules();
  });
});
