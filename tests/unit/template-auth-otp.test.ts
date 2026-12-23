/**
 * Plantilla de autenticación para el código de la reserva online: formato fijo de Meta al
 * darla de alta y parámetros de autenticación (cuerpo + botón) al enviarla.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('@/lib/database', () => ({
  db: {
    shop: { findUnique: vi.fn() },
    whatsAppTemplate: { findMany: vi.fn(), update: vi.fn() },
  },
}));

import { db } from '@/lib/database';
import { encryptSecret } from '@/lib/security/secret-box';
import { buildAuthTemplateComponents, registerPendingMetaTemplates } from '@/lib/whatsapp/template-manager';
import { buildDefaultTemplates } from '@/lib/whatsapp/template-seeder';
import { sendWhatsAppAuthCode } from '@/lib/whatsapp/sender';

const TOKEN = 'EAAG-token-de-prueba';
const entorno = { ...process.env };
const AUTH_COMPONENTS = [
  { type: 'BODY', add_security_recommendation: true },
  { type: 'FOOTER', code_expiration_minutes: 10 },
  { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE' }] },
];

function metaShop(provider = 'META') {
  return {
    id: 'shop_1',
    whatsappProvider: provider,
    metaAccessToken: encryptSecret(TOKEN, { shopId: 'shop_1', field: 'metaAccessToken' }),
    metaPhoneNumberId: 'PNID_1',
    metaBusinessAccountId: 'WABA1',
    wabaId: null,
    twilioAccountSid: null,
    twilioAuthToken: null,
  } as any;
}

beforeEach(() => {
  process.env.SECRET_ENCRYPTION_KEYS = JSON.stringify({ k1: Buffer.alloc(32, 7).toString('base64') });
  process.env.SECRET_ENCRYPTION_ACTIVE_KEY = 'k1';
  vi.mocked(db.shop.findUnique).mockResolvedValue(metaShop());
  vi.mocked(db.whatsAppTemplate.update).mockResolvedValue({} as any);
});

afterEach(() => {
  process.env = { ...entorno };
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('plantilla de autenticación', () => {
  it('los componentes son los que exige Meta para códigos', () => {
    expect(buildAuthTemplateComponents(10)).toEqual(AUTH_COMPONENTS);
  });

  it('al darla de alta en Meta envía el formato de autenticación, sin texto libre', async () => {
    vi.mocked(db.whatsAppTemplate.findMany).mockResolvedValue([
      { id: 't1', name: 'codigo_reserva_demo', language: 'es', category: 'AUTHENTICATION', bodyText: '*{{1}}* es tu código de verificación.', variables: { '1': '123456' } },
    ] as any);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ id: 'meta_1', status: 'PENDING' }) });
    vi.stubGlobal('fetch', fetchMock);

    const r = await registerPendingMetaTemplates('shop_1');

    expect(r.errors).toEqual([]);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.category).toBe('AUTHENTICATION');
    expect(body.components).toEqual(AUTH_COMPONENTS);
  });

  it('el sembrado incluye la plantilla del código de reserva', () => {
    const t = buildDefaultTemplates('Demo').find((x) => x.purpose === 'booking_otp');
    expect(t).toBeDefined();
    expect(t!.name).toBe('codigo_reserva_demo');
    expect(t!.category).toBe('AUTHENTICATION');
  });
});

describe('sendWhatsAppAuthCode', () => {
  it('envía el código en el cuerpo y en el botón desde el número de la clínica', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.1' }] }) });
    vi.stubGlobal('fetch', fetchMock);

    const r = await sendWhatsAppAuthCode({ shopId: 'shop_1', to: '+34612345678', templateName: 'codigo_reserva_demo', code: '482913' });

    expect(r).toEqual({ success: true, messageId: 'wamid.1' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/PNID_1\/messages$/);
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    const body = JSON.parse(init.body);
    expect(body.to).toBe('34612345678');
    expect(body.template.name).toBe('codigo_reserva_demo');
    expect(body.template.components).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: '482913' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '482913' }] },
    ]);
  });

  it('con Twilio no envía nada', async () => {
    vi.mocked(db.shop.findUnique).mockResolvedValue(metaShop('TWILIO'));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const r = await sendWhatsAppAuthCode({ shopId: 'shop_1', to: '+34612345678', templateName: 'x', code: '482913' });

    expect(r).toEqual({ success: false, error: 'provider_not_supported' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
