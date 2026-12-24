/**
 * Meta aprueba plantillas por webhook y manda el id de la cuenta en `entry.id`, no dentro
 * de `value`. Se buscaba solo en `value`, así que cada aprobación se descartaba y la
 * plantilla seguía «pendiente» aquí: ni confirmaciones ni avisos, sin ningún error.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { createHmac } from 'crypto';

const { db } = vi.hoisted(() => ({
  db: {
    shop: { findFirst: vi.fn(), findUnique: vi.fn() },
    whatsAppTemplate: { updateMany: vi.fn(), findMany: vi.fn() },
    channelIncident: { findMany: vi.fn() },
  },
}));
vi.mock('@/lib/database', () => ({ db }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ success: true }), extractIP: () => '1.1.1.1',
  rateLimitResponse: () => new Response('rate', { status: 429 }),
}));
vi.mock('@/lib/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/security/shop-secrets', async (orig) => ({ ...(await orig() as object), decryptShopSecrets: (r: unknown) => r }));

process.env.FACEBOOK_APP_SECRET = 'S';
import { POST } from '@/app/api/whatsapp/webhook/route';
import { syncPendingMetaTemplates } from '@/lib/whatsapp/template-manager';

beforeEach(() => {
  vi.clearAllMocks();
  db.shop.findFirst.mockResolvedValue({ id: 'S1' });
  db.shop.findUnique.mockResolvedValue({ id: 'S1', metaAccessToken: 't', metaBusinessAccountId: 'CUENTA' });
  db.whatsAppTemplate.updateMany.mockResolvedValue({ count: 1 });
  db.channelIncident.findMany.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllGlobals());

describe('estado de las plantillas de Meta', () => {
  it('aplica la aprobación con el id de la cuenta que viene en entry.id', async () => {
    const raw = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: 'CUENTA', changes: [{ field: 'message_template_status_update', value: { event: 'APPROVED', message_template_name: 'aviso_x' } }] }],
    });
    const sig = 'sha256=' + createHmac('sha256', 'S').update(raw).digest('hex');
    await POST(new Request('http://x', { method: 'POST', headers: { 'x-hub-signature-256': sig }, body: raw }) as never);
    expect(db.shop.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { metaBusinessAccountId: 'CUENTA' } }));
    expect(db.whatsAppTemplate.updateMany).toHaveBeenCalledWith({ where: { shopId: 'S1', name: 'aviso_x' }, data: { status: 'APPROVED' } });
  });

  it('pone al día las que siguen pendientes y no toca las que Meta aún revisa', async () => {
    db.whatsAppTemplate.findMany.mockResolvedValue([{ name: 'a' }, { name: 'b' }]);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: [
      { name: 'a', status: 'APPROVED' }, { name: 'b', status: 'PENDING' }, { name: 'ajena', status: 'APPROVED' },
    ] })));
    expect(await syncPendingMetaTemplates('S1')).toBe(1);
    expect(db.whatsAppTemplate.updateMany).toHaveBeenCalledTimes(1);
    expect(db.whatsAppTemplate.updateMany).toHaveBeenCalledWith({
      where: { shopId: 'S1', name: 'a', status: 'PENDING' }, data: { status: 'APPROVED', rejectionReason: null },
    });
  });

  it('sin pendientes no llama a Meta', async () => {
    db.whatsAppTemplate.findMany.mockResolvedValue([]);
    const f = vi.fn(); vi.stubGlobal('fetch', f);
    expect(await syncPendingMetaTemplates('S1')).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });
});
