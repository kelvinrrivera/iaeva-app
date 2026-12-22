import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@/lib/database', () => ({
  db: { shop: { update: vi.fn(), findFirst: vi.fn() } },
}));
vi.mock('@/lib/whatsapp/meta-graph', () => ({
  exchangeCodeForToken: vi.fn(),
  verifyToken: vi.fn(),
  getPhoneNumberStatus: vi.fn(),
  subscribeApp: vi.fn(),
  registerPhone: vi.fn(),
  listWabaPhoneNumberIds: vi.fn(),
  MetaGraphError: class extends Error {
    code: string; httpStatus: number; kind: string;
    constructor(m: string, code = 'X', httpStatus = 0, _meta?: unknown, kind = 'request') {
      super(m); this.code = code; this.httpStatus = httpStatus; this.kind = kind;
    }
  },
}));
vi.mock('@/lib/whatsapp/template-seeder', () => ({
  seedDefaultTemplates: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/whatsapp/health-check', () => ({
  runHealthCheck: vi.fn().mockResolvedValue({
    ready: true, canReceive: true, canSend: true,
    critical: [], warnings: [], recoverable: [],
  }),
}));

// Required env vars for the module to import
process.env.META_APP_ID = 'APP1';
process.env.FACEBOOK_APP_SECRET = 'SECRET1';
process.env.WHATSAPP_SYSTEM_USER_TOKEN = 'SYS_TOKEN';

import { connectWhatsAppToShop } from '@/lib/whatsapp/embedded-signup';
import { db } from '@/lib/database';
import * as graph from '@/lib/whatsapp/meta-graph';

describe('connectWhatsAppToShop', () => {
  beforeEach(() => {
    vi.mocked(db.shop.update).mockReset().mockResolvedValue({} as any);
    vi.mocked(db.shop.findFirst).mockReset().mockResolvedValue(null);
    vi.mocked(graph.listWabaPhoneNumberIds).mockReset().mockResolvedValue(['P1']);
    vi.mocked(graph.exchangeCodeForToken).mockReset().mockResolvedValue('USER_TOKEN');
    vi.mocked(graph.verifyToken).mockReset().mockResolvedValue({ id: 'me' });
    vi.mocked(graph.getPhoneNumberStatus).mockReset().mockResolvedValue({
      id: 'P1',
      display_phone_number: '+1 809 555 0000',
      verified_name: 'X',
      status: 'CONNECTED',
      platform_type: 'CLOUD_API',
    });
    vi.mocked(graph.subscribeApp).mockReset().mockResolvedValue(undefined);
    vi.mocked(graph.registerPhone).mockReset().mockResolvedValue(undefined);
  });

  it('Coexistence: skips /register, persists coexistenceMode=true', async () => {
    await connectWhatsAppToShop({
      shopId: 'S1',
      code: 'CODE',
      wabaId: 'WABA1',
      phoneNumberId: 'P1',
      featureType: 'coexistence',
    });
    expect(graph.registerPhone).not.toHaveBeenCalled();
    const updateCall = vi.mocked(db.shop.update).mock.calls[0][0] as any;
    expect(updateCall.data.coexistenceMode).toBe(true);
  });

  it('Coexistence: subscribes with smb_message_echoes', async () => {
    await connectWhatsAppToShop({
      shopId: 'S1', code: 'CODE', wabaId: 'WABA1', phoneNumberId: 'P1',
      featureType: 'coexistence',
    });
    const fields = vi.mocked(graph.subscribeApp).mock.calls[0][2];
    expect(fields).toContain('smb_message_echoes');
    expect(fields).toContain('messages');
  });

  it('Cloud API: calls /register, persists coexistenceMode=false', async () => {
    await connectWhatsAppToShop({
      shopId: 'S1', code: 'CODE', wabaId: 'WABA1', phoneNumberId: 'P1',
      featureType: 'cloud_api',
    });
    expect(graph.registerPhone).toHaveBeenCalledWith('P1', expect.any(String));
    const updateCall = vi.mocked(db.shop.update).mock.calls[0][0] as any;
    expect(updateCall.data.coexistenceMode).toBe(false);
  });

  it('Cloud API: subscribes WITHOUT smb_message_echoes', async () => {
    await connectWhatsAppToShop({
      shopId: 'S1', code: 'CODE', wabaId: 'WABA1', phoneNumberId: 'P1',
      featureType: 'cloud_api',
    });
    const fields = vi.mocked(graph.subscribeApp).mock.calls[0][2];
    expect(fields).not.toContain('smb_message_echoes');
  });

  it('Cloud API: surfaces PHONE_IN_USE error from /register', async () => {
    const err: any = new Error('phone in use');
    err.code = 'PHONE_IN_USE';
    vi.mocked(graph.registerPhone).mockRejectedValue(err);

    await expect(connectWhatsAppToShop({
      shopId: 'S1', code: 'CODE', wabaId: 'WABA1', phoneNumberId: 'P1',
      featureType: 'cloud_api',
    })).rejects.toMatchObject({ code: 'PHONE_IN_USE' });
  });

  // Revisión de seguridad 2026-12-22, A3: wabaId y phoneNumberId llegan del navegador y el
  // token de sistema ve las cuentas de todos los clientes. La pertenencia se comprueba con
  // el token del usuario que acaba de iniciar sesión en Meta.
  describe('pertenencia del número', () => {
    const params = { shopId: 'S1', code: 'CODE', wabaId: 'WABA1', phoneNumberId: 'P1', featureType: 'cloud_api' as const };

    it('comprueba la cuenta con el token del usuario, no con el de sistema', async () => {
      await connectWhatsAppToShop(params);
      expect(graph.listWabaPhoneNumberIds).toHaveBeenCalledWith('WABA1', 'USER_TOKEN');
    });

    it('rechaza un número que no está en la cuenta del usuario', async () => {
      vi.mocked(graph.listWabaPhoneNumberIds).mockResolvedValue(['OTRO']);
      await expect(connectWhatsAppToShop(params)).rejects.toMatchObject({ code: 'NOT_OWNER' });
      expect(graph.subscribeApp).not.toHaveBeenCalled();
      expect(graph.registerPhone).not.toHaveBeenCalled();
      expect(db.shop.update).not.toHaveBeenCalled();
    });

    it('rechaza una cuenta a la que el usuario no tiene acceso', async () => {
      vi.mocked(graph.listWabaPhoneNumberIds).mockRejectedValue(
        new (graph.MetaGraphError as any)('Unsupported get request', 'META_API_ERROR', 400),
      );
      await expect(connectWhatsAppToShop(params)).rejects.toMatchObject({ code: 'NOT_OWNER' });
      expect(db.shop.update).not.toHaveBeenCalled();
    });

    it('si Meta no responde, no lo confunde con falta de permiso', async () => {
      const caida = new (graph.MetaGraphError as any)('sin red', 'TRANSPORT_FAILED', 0, undefined, 'transport');
      vi.mocked(graph.listWabaPhoneNumberIds).mockRejectedValue(caida);
      await expect(connectWhatsAppToShop(params)).rejects.toBe(caida);
    });

    it('rechaza un número ya conectado a otra clínica', async () => {
      vi.mocked(db.shop.findFirst).mockResolvedValue({ id: 'OTRA' } as any);
      await expect(connectWhatsAppToShop(params)).rejects.toMatchObject({ code: 'PHONE_ALREADY_CONNECTED' });
      expect(vi.mocked(db.shop.findFirst).mock.calls[0][0]).toMatchObject({
        where: { metaPhoneNumberId: 'P1', NOT: { id: 'S1' } },
      });
      expect(db.shop.update).not.toHaveBeenCalled();
    });
  });
});
