/** El adjunto de un paciente solo lo ve su clínica, y nunca se ejecuta en nuestro dominio. */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  user: { id: 'u1', shopId: 'S1', role: 'ORG_ADMIN' } as any,
  conversation: vi.fn(), message: vi.fn(), open: vi.fn(),
}));
vi.mock('@/lib/auth-middleware', () => ({ withAuth: (cb: any) => cb(h.user) }));
vi.mock('@/lib/db', () => ({ prisma: { whatsAppConversation: { findFirst: h.conversation }, inboxMessage: { findFirst: h.message } } }));
vi.mock('@/lib/whatsapp/meta-media', () => { class MediaUnavailableError extends Error {} return { MediaUnavailableError, openMetaMedia: h.open }; });

import { GET } from '@/app/api/inbox/conversations/[id]/messages/[messageId]/media/route';
import { MediaUnavailableError } from '@/lib/whatsapp/meta-media';

const get = () => GET(new Request('http://x') as any, { params: Promise.resolve({ id: 'c1', messageId: 'm1' }) });

beforeEach(() => {
  h.conversation.mockReset().mockResolvedValue({ id: 'c1', shopId: 'S1' });
  h.message.mockReset().mockResolvedValue({ mediaRef: '123', mediaType: 'image/jpeg' });
  h.open.mockReset().mockImplementation(async () => new Response('bytes'));
});

describe('adjunto de la bandeja', () => {
  it('entrega la foto sin guardarla en caché', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(h.open).toHaveBeenCalledWith('123', 'S1', expect.any(Number));
  });
  it('busca el mensaje dentro de la conversación y la clínica', async () => {
    await get();
    expect(h.message.mock.calls[0][0].where).toEqual({ id: 'm1', shopId: 'S1', conversationId: 'c1' });
  });
  it('una conversación ajena da 404 y no se pide nada a WhatsApp', async () => {
    h.conversation.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    expect(h.open).not.toHaveBeenCalled();
  });
  it.each(['text/html', 'image/svg+xml', 'application/pdf', null])('un %s se descarga, no se muestra', async (mediaType) => {
    h.message.mockResolvedValue({ mediaRef: '123', mediaType });
    const res = await get();
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment/);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
  it('si WhatsApp ya lo borró, lo dice', async () => {
    h.open.mockRejectedValue(new MediaUnavailableError('404'));
    expect((await get()).status).toBe(410);
  });
});
