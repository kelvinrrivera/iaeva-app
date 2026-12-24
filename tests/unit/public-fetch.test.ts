import { describe, expect, it } from 'vitest';
import type { LookupAddress } from 'node:dns';
import { guardedLookup, isPrivateAddress, normalizePublicUrl, PublicFetchError } from '@/lib/net/public-fetch';

describe('isPrivateAddress', () => {
  it.each(['::ffff:7f00:1', '::ffff:a9fe:a9fe', '::ffff:10.0.0.1', '64:ff9b::a00:1', '64:ff9b::7f00:1', '64:ff9b::1', '64:ff9b::192.168.1.1', '64:ff9b:1::a00:1', '2002:7f00:1::', '198.18.0.1', '192.0.0.8', '255.255.255.255', 'no-es-ip'])(
    '%s no es pública', (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(['104.16.0.1', '64:ff9b::566d:600f', '64:ff9b::8.8.8.8', '2606:4700::1111', '2a00:1450:4003::1'])('%s es pública', (ip) => expect(isPrivateAddress(ip)).toBe(false));
});

describe('normalizePublicUrl', () => {
  it.each(['http://[::ffff:127.0.0.1]/', 'http://2130706433/', 'http://0x7f.1/', 'http://127.0.0.1', 'https://x.com:6379', 'localhost.', 'db.internal'])(
    'rechaza %s', (u) => expect(() => normalizePublicUrl(u)).toThrow(PublicFetchError));
  it('acepta una web normal', () => expect(normalizePublicUrl(' www.clinicasol.com ').href).toBe('https://www.clinicasol.com/'));
});

describe('guardedLookup', () => {
  const run = (found: LookupAddress[], all = true) => new Promise<{ err: unknown; got: unknown }>((r) =>
    guardedLookup((_h, done) => done(null, found))('x.com', { all }, ((err: unknown, got: unknown) => r({ err, got })) as never));

  it('corta la conexión si una sola de las direcciones es privada', async () => {
    const { err } = await run([{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.5', family: 4 }]);
    expect(err).toMatchObject({ code: 'blocked' });
  });
  it('conecta a la dirección que ha comprobado', async () => {
    expect(await run([{ address: '8.8.8.8', family: 4 }], false)).toEqual({ err: null, got: '8.8.8.8' });
  });
});
