/** Un paciente inventado nunca provoca un envío real; uno de verdad nunca se silencia. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
vi.mock('@/lib/database', () => ({ db: { shop: { findUnique: vi.fn(async () => { throw new Error('no debía llegar aquí'); }) } } }));
import { isFictionalNumber } from '@/lib/whatsapp/fictional';
import * as sender from '@/lib/whatsapp/sender';

const to = '18295550142'; const shopId = 's1';
describe('números de ficción', () => {
  const fetchSpy = vi.fn();
  beforeEach(() => { fetchSpy.mockReset(); vi.stubGlobal('fetch', fetchSpy); });
  afterEach(() => vi.unstubAllGlobals());

  it.each(['18095550100', '+1 829-555-0199', '18495550142'])('%s es de ficción', (n) => expect(isFictionalNumber(n)).toBe(true));
  it.each(['18095550200', '18095551234', '34612345678', '33655501423', '8095550142', '', null])('%s no lo es', (n) => expect(isFictionalNumber(n)).toBe(false));

  it.each([
    ['texto', () => sender.sendWhatsAppMessage({ to, message: 'hola', shopId })],
    ['plantilla', () => sender.sendWhatsAppTemplate({ to, templateName: 'x', shopId })],
    ['código', () => sender.sendWhatsAppAuthCode({ to, shopId, templateName: 'x', code: '123456' })],
    ['botones', () => sender.sendInteractiveButtons({ to, shopId, bodyText: 'x', buttons: [{ id: 'a', title: 'A' }] as any })],
    ['lista', () => sender.sendInteractiveList({ to, shopId, bodyText: 'x', buttonLabel: 'Ver', sections: [{ title: 's', rows: [{ id: 'a', title: 'A' }] }] })],
    ['ubicación', () => sender.sendLocation({ to, shopId, latitude: 1, longitude: 1 })],
  ])('%s: se da por enviado sin salir a la red', async (_n, send) => {
    const r = await send();
    expect(r).toMatchObject({ success: true, messageId: expect.stringMatching(/^demo\./) });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
