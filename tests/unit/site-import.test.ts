import { describe, expect, it } from 'vitest';
import { htmlToText, isPrivateAddress, normalizeSiteUrl, ImportError } from '@/lib/onboarding/site-import';

describe('isPrivateAddress', () => {
  it.each(['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.16.5.4', '192.168.1.1', '0.0.0.0', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'])(
    '%s es privada', (ip) => expect(isPrivateAddress(ip)).toBe(true),
  );
  it.each(['8.8.8.8', '172.32.0.1', '2606:4700::1111'])('%s es pública', (ip) => expect(isPrivateAddress(ip)).toBe(false));
});

describe('normalizeSiteUrl', () => {
  it('añade https y acepta rutas', () => {
    expect(normalizeSiteUrl('clinicasol.com/servicios').toString()).toBe('https://clinicasol.com/servicios');
  });
  it.each(['localhost:3000', 'ftp://x.com', 'http://user:pw@x.com', 'intranet', 'algo.local'])('rechaza %s', (u) => {
    expect(() => normalizeSiteUrl(u)).toThrow(ImportError);
  });
});

describe('htmlToText', () => {
  it('quita scripts, estilos y etiquetas y conserva el texto', () => {
    const t = htmlToText('<html><style>.x{}</style><script>alert(1)</script><h1>Servicios</h1><ul><li>Limpieza dental &ndash; 50&nbsp;€</li><li>Blanqueamiento</li></ul></html>');
    expect(t).toContain('Servicios');
    expect(t).toContain('Limpieza dental');
    expect(t).toContain('Blanqueamiento');
    expect(t).not.toContain('alert');
    expect(t).not.toContain('.x{}');
  });
});
