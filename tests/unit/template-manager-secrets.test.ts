/**
 * Regresión: el gestor de plantillas mandaba a Meta el token **cifrado** tal como estaba
 * en la base, y Meta respondía «Bad signature» a todas las plantillas.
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
import { registerPendingMetaTemplates } from '@/lib/whatsapp/template-manager';

const TOKEN = 'EAAG-token-en-claro-de-prueba';
const entorno = { ...process.env };

beforeEach(() => {
  process.env.SECRET_ENCRYPTION_KEYS = JSON.stringify({ k1: Buffer.alloc(32, 7).toString('base64') });
  process.env.SECRET_ENCRYPTION_ACTIVE_KEY = 'k1';
  vi.mocked(db.shop.findUnique).mockResolvedValue({
    id: 'shop_1',
    whatsappProvider: 'META',
    metaAccessToken: encryptSecret(TOKEN, { shopId: 'shop_1', field: 'metaAccessToken' }),
    metaBusinessAccountId: 'WABA1',
    wabaId: null,
  } as any);
  vi.mocked(db.whatsAppTemplate.findMany).mockResolvedValue([
    { id: 't1', name: 'aviso_x', language: 'es', category: 'UTILITY', bodyText: 'Hola, {{1}}. Prueba.', variables: { '1': 'María' } },
  ] as any);
  vi.mocked(db.whatsAppTemplate.update).mockResolvedValue({} as any);
});

afterEach(() => {
  process.env = { ...entorno };
  vi.unstubAllGlobals();
});

describe('registerPendingMetaTemplates', () => {
  it('envía a Meta el token descifrado, nunca el cifrado', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => ({ id: 'meta_1', status: 'PENDING' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const r = await registerPendingMetaTemplates('shop_1');

    expect(r.errors).toEqual([]);
    expect(fetchMock).toHaveBeenCalled();
    const headers = fetchMock.mock.calls[0][1].headers;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });
});
