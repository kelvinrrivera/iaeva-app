/** Archivos y notas de voz que el equipo envía desde la bandeja. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ shop: null as Record<string, unknown> | null }));
vi.mock('@/lib/database', () => ({ db: { shop: { findUnique: async () => h.shop } } }));
vi.mock('@/lib/security/shop-secrets', () => ({ decryptShopSecrets: (s: unknown) => s }));

import { cleanFilename, extensionFor, identifyFile } from '@/lib/inbox/attachment';
import { webmToOgg } from '@/lib/inbox/webm-to-ogg';
import { MediaSendError, sendWhatsAppMedia, uploadMedia } from '@/lib/whatsapp/media-send';

/** 0,3 s de tono en WebM/Opus, sin duración en la cabecera, como graba Chrome. */
const WEBM = new Uint8Array(Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHNTbuMU6uEElTDZ1OsggE/7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmpyrXsYMPQkBNgI1MYXZmNjMuMTYuMTAwV0GNTGF2ZjYzLjE2LjEwMBZUrmvtrgEAAAAAAABk14EBc8WINGs6kvuMstycgQAitZyDdW5kiIEAhoZBX09QVVNWqoNjLqBWu4QExLQAg4ECI+ODhAExLQDhkZ+BAbWIQOdwAAAAAABiZIEQY6KTT3B1c0hlYWQBATgBgLsAAAAAABJUw2fZc3OgY8CAZ8iaRaOHRU5DT0RFUkSHjUxhdmY2My4xNi4xMDBzc7NjwItjxYg0azqS+4yy3GfIokWjh0VOQ09ERVJEh5VMYXZjNjMuMjQuMTAwIGxpYm9wdXMfQ7Z1Q3rngQCjyYEAAIB4ggG3bH5A5gAACr6ap77/toXXCnHg3Wug48bFwzLGZB5uY1I6RQyKU49EGLCMZKvsmJZ5bFRTMFVOguQWyllJ2McJXVmjtYEAFYB4oz/3rJiFA1dMJSf1isP1jHaHr35ac13H2dbOQy0JSa9vzzq0LfqVYlmOmSJv6e7Do7CBACmAeJujElFFAKzRVf+nkbT2HBiTigk9T1FNcFacBA7nITxJCdJ/iT/F/KHFfgOju4EAPYB4m6MRtBy/qJsXfD7Gp0tZC3Xdr0/ycNUrIbC1zTFWoNnZLOzEeumN4R43r2mCeq+ketqooV+Wo7iBAFGAeJujX3Wc/EXQtDgFnDMSoQG7hB1Ns9Dm476LCvNhUv48CioKyVDhyrwzUIeNm8+Kzwbi+qO9gQBlgHiboxJTqkS656VlgPYHaH4V2Q82WZbT6qhcxXJa9Zt1XwwBbRi3RnelJsqL0DFRUblyxjd5L0KFY6OxgQB5gHibo191nPxJSiLqwsbHMeVvnHQ9TwmyM+t1xG/JSW090Sn2Nd/DO/SRqw7ehqO2gQCNgHiboxJWziOIdJDkA2/OMUdiPXPgNyIG6TUriWWL0/2ElbE4VNT7wyGhD0QnWH3TivwGo7yBAKGAeJujEbQcv1JQ/5Q7GwDgJHa+GJIjwKknNk/go5MI9f4Jj0ZXCAVBLbD+cvRqKuAzLbtDdwWFDYujtYEAtYBImysfdZz8RZ5ykSNqlBOlDUsphGhAlnZ0YcQxrYOAL4g656PpUWn07TYa7WEjahjoo7CBAMmASJsq0lOqRLgcBtXu6tTQpvOHsIVY5o1LTlvdRYDUNx6oVF9bkKss/WEH9JKjr4EA3YBImysfdZz8Re9M4cdjnrRdP06tFg1lobCfoMOSXUtF/uLL0xJaHpDRLsvgo7aBAPGASJsq0lOqSE6gtVgDeP3bRvlat7LKA8xNbausLyUcNh703Sbowj0xJooMv/iGS8PeKkCjsoEBBYBImyrRtBy/UiiA0V2tETZXcwSag0LXrRvA3oVVN1U3Ty9K5HYBVgT7yDizfBBQo7GBARmASJsrH3Wc/EXQs+V5fElEc2iZiZFTYOb8B2/RmpaeIN9b49mRJ0/Zm2vx42hIoKmhnYEBLQBIBdFHOi7/7MbdgOxVdrfB7UGDPZjobFdAm4EHdaKEAM3+YA==', 'base64'));
const bytes = (...b: number[]) => new Uint8Array(b);
const PDF = new TextEncoder().encode('%PDF-1.7 prueba');

describe('tipo de archivo', () => {
  it('lo reconoce por extensión y contenido', () => {
    expect(identifyFile('receta.PDF', PDF)).toEqual({ mime: 'application/pdf', kind: 'document' });
    expect(identifyFile('a.jpg', bytes(0xff, 0xd8, 0xff, 0xe0))).toEqual({ mime: 'image/jpeg', kind: 'image' });
    expect(identifyFile('a.m4a', bytes(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70))).toEqual({ mime: 'audio/mp4', kind: 'audio' });
  });
  it.each([
    ['página.html', new TextEncoder().encode('<script>')],
    ['programa.pdf', bytes(0x4d, 0x5a, 0, 0)],
    ['binario.txt', bytes(0x41, 0, 0x42)],
    ['vacio.txt', bytes()],
    ['sin-extension', PDF],
    ['x.constructor', PDF],
  ])('rechaza %s', (name, content) => expect(identifyFile(name, content)).toBeNull());
  it('limpia el nombre que verá el paciente', () => {
    expect(cleanFilename('../../etc/receta de Ana.pdf')).toBe('receta de Ana.pdf');
    expect(cleanFilename('factura\u202efdp.pdf')).toBe('facturafdp.pdf');
    expect(cleanFilename(`${'a'.repeat(300)}.pdf`)).toHaveLength(104);
    expect(extensionFor('application/pdf')).toBe('.pdf');
    expect(extensionFor('text/html')).toBe('');
  });
});

describe('nota de voz: WebM → Ogg', () => {
  it('conserva el audio en páginas Ogg con suma de control correcta', () => {
    const ogg = webmToOgg(WEBM)!;
    const v = new DataView(ogg.buffer);
    const pages: { type: number; granule: bigint; first: string }[] = [];
    for (let at = 0; at < ogg.length;) {
      expect(new TextDecoder().decode(ogg.subarray(at, at + 4))).toBe('OggS');
      const n = ogg[at + 26];
      const size = ogg.subarray(at + 27, at + 27 + n).reduce((a, b) => a + b, 0);
      const end = at + 27 + n + size;
      const copy = ogg.slice(at, end);
      copy.fill(0, 22, 26);
      let crc = 0;
      for (const b of copy) { crc ^= b << 24; for (let k = 0; k < 8; k++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1; }
      expect(v.getUint32(at + 22, true)).toBe(crc >>> 0);
      pages.push({ type: ogg[at + 5], granule: v.getBigInt64(at + 6, true), first: new TextDecoder().decode(ogg.subarray(at + 27 + n, at + 35 + n)) });
      at = end;
    }
    expect(pages.slice(0, 2).map((p) => p.first)).toEqual(['OpusHead', 'OpusTags']);
    expect(pages[0].type).toBe(2);
    expect(pages.at(-1)!.type).toBe(4);
    // 0,3 s a 48 kHz, más el relleno del códec.
    expect(Number(pages.at(-1)!.granule)).toBeGreaterThanOrEqual(14_400);
    expect(Number(pages.at(-1)!.granule)).toBeLessThan(17_000);
    expect(identifyFile('nota.ogg', ogg)).toEqual({ mime: 'audio/ogg', kind: 'audio' });
  });
  it('devuelve null con algo que no es una grabación', () => {
    expect(webmToOgg(PDF)).toBeNull();
    expect(webmToOgg(bytes())).toBeNull();
    expect(webmToOgg(WEBM.slice(0, 60))).toBeNull();
  });
});

describe('envío a WhatsApp', () => {
  const calls: { url: string; init: RequestInit }[] = [];
  let replies: { status: number; body: unknown }[];
  beforeEach(() => {
    h.shop = { id: 's1', whatsappProvider: 'META', metaAccessToken: 'tok', metaPhoneNumberId: '99' };
    calls.length = 0;
    replies = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const r = replies.shift()!;
      return new Response(JSON.stringify(r.body), { status: r.status });
    });
  });
  const sent = (i: number) => JSON.parse(String(calls[i].init.body));

  it('sube el archivo con su tipo y devuelve el identificador', async () => {
    replies = [{ status: 200, body: { id: 777 } }];
    await expect(uploadMedia('s1', { bytes: PDF, mime: 'application/pdf', filename: 'receta.pdf' })).resolves.toBe('777');
    const form = calls[0].init.body as FormData;
    expect(calls[0].url).toMatch(/\/99\/media$/);
    expect(form.get('messaging_product')).toBe('whatsapp');
    expect((form.get('file') as File).name).toBe('receta.pdf');
    expect((form.get('file') as File).type).toBe('application/pdf');
  });
  it('envía el documento con nombre y texto', async () => {
    replies = [{ status: 200, body: { messages: [{ id: 'wamid.1' }] } }];
    await expect(sendWhatsAppMedia('s1', '+34 600 000 000', { mediaId: '777', kind: 'document', filename: 'receta.pdf', caption: 'Tu receta' }))
      .resolves.toEqual({ success: true, messageId: 'wamid.1' });
    expect(sent(0)).toMatchObject({ to: '34600000000', type: 'document', document: { id: '777', filename: 'receta.pdf', caption: 'Tu receta' } });
  });
  it('si rechaza la nota de voz, la manda como audio normal', async () => {
    replies = [{ status: 400, body: { error: { code: 100 } } }, { status: 200, body: { messages: [{ id: 'wamid.2' }] } }];
    const r = await sendWhatsAppMedia('s1', '34600000000', { mediaId: '1', kind: 'audio', voice: true });
    expect(r.success).toBe(true);
    expect(sent(0).audio).toEqual({ id: '1', voice: true });
    expect(sent(1).audio).toEqual({ id: '1' });
  });
  it('un paciente de demostración no sale a WhatsApp', async () => {
    expect((await sendWhatsAppMedia('s1', '18095550101', { mediaId: '1', kind: 'image' })).success).toBe(true);
    expect(calls).toHaveLength(0);
  });
  it('sin número propio lo explica', async () => {
    h.shop = { id: 's1', whatsappProvider: 'TWILIO' };
    await expect(uploadMedia('s1', { bytes: PDF, mime: 'application/pdf', filename: 'a.pdf' })).rejects.toThrow(MediaSendError);
    expect(calls).toHaveLength(0);
  });
});
