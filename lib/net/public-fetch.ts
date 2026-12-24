/**
 * Leer una página web cuya dirección escribe un desconocido, sin que el servidor pueda
 * usarse para alcanzar su propia red (SSRF).
 *
 *  - Solo http(s) en sus puertos habituales y solo direcciones públicas.
 *  - La IP se comprueba **en la propia conexión**: resolver el nombre antes y conectar
 *    después deja que un DNS malicioso responda una IP pública a la comprobación y una
 *    privada a la conexión.
 *  - Cada redirección vuelve a pasar por lo mismo.
 *  - Un único plazo para todo y un tamaño máximo, también ya descomprimido.
 */

import { lookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import zlib from 'node:zlib';

const MAX_REDIRECTS = 3;

export type PublicFetchCode = 'invalid_url' | 'blocked' | 'fetch_failed' | 'not_html';

export class PublicFetchError extends Error {
  constructor(public code: PublicFetchCode, message: string) {
    super(message);
  }
}

const RESERVED_V4 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) RESERVED_V4.addSubnet(net, bits, 'ipv4');

/** Direcciones globales de IPv6. Todo lo demás (bucle, enlace local, privadas) se rechaza. */
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');
/** Dentro de las globales, las que esconden una IPv4 o son de documentación. */
const RESERVED_V6 = new BlockList();
for (const [net, bits] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]] as const) RESERVED_V6.addSubnet(net, bits, 'ipv6');

/**
 * NAT64: las redes solo IPv6 dan a las webs IPv4 una dirección 64:ff9b:: con la IPv4 dentro.
 * Lo que cuenta es esa IPv4.
 */
const NAT64 = new BlockList();
NAT64.addSubnet('64:ff9b::', 96, 'ipv6');

function embeddedV4(ip: string): string {
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (dotted) return dotted[1];
  // El analizador de URL deja la dirección en su forma canónica, con los dos últimos grupos en hexadecimal.
  const groups = new URL(`http://[${ip}]/`).hostname.slice(1, -1).split('::').pop()!.split(':');
  const [hi, lo] = [groups.at(-2) || '0', groups.at(-1) || '0'].map((g) => parseInt(g, 16));
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
}

/** ¿Es una dirección a la que un servidor no debe ir por encargo de un desconocido? Pura. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return RESERVED_V4.check(ip, 'ipv4');
  if (isIP(ip) === 6 && NAT64.check(ip, 'ipv6')) return isPrivateAddress(embeddedV4(ip));
  if (isIP(ip) === 6) return !GLOBAL_V6.check(ip, 'ipv6') || RESERVED_V6.check(ip, 'ipv6');
  return true;
}

/** Normaliza lo que escribe la persona («clinicasol.com» → https://clinicasol.com/). */
export function normalizePublicUrl(raw: string): URL {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw new PublicFetchError('invalid_url', 'Esa dirección no parece una web. Escríbela como clinicasol.com');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new PublicFetchError('invalid_url', 'Solo se pueden leer webs (http o https).');
  if (url.username || url.password) throw new PublicFetchError('invalid_url', 'La dirección no puede llevar usuario ni contraseña.');
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const literal = host.replace(/^\[|\]$/g, '');
  const local = host === 'localhost' || /\.(local|localhost|internal|lan|home|test)$/.test(host);
  if (local || url.port || (isIP(literal) ? isPrivateAddress(literal) : !host.includes('.'))) {
    throw new PublicFetchError('blocked', 'Esa dirección no es una web pública.');
  }
  return url;
}

type Resolver = (host: string, done: (err: NodeJS.ErrnoException | null, found: LookupAddress[]) => void) => void;
const systemResolver: Resolver = (host, done) => lookup(host, { all: true }, done);

/** Resuelve el nombre para la conexión y la corta si alguna de sus direcciones no es pública. */
export function guardedLookup(resolve: Resolver = systemResolver): LookupFunction {
  return (host, options, callback) => {
    resolve(host, (err, found) => {
      if (err || !found?.length) return callback(new PublicFetchError('fetch_failed', 'No encuentro esa web. Revisa la dirección.'), '', 4);
      if (found.some((a) => isPrivateAddress(a.address))) {
        return callback(new PublicFetchError('blocked', 'Esa dirección no es una web pública.'), '', 4);
      }
      if (options.all) (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, found);
      else callback(null, found[0].address, found[0].family);
    });
  };
}

export interface PublicPage {
  url: URL;
  html: string;
}

export interface FetchOptions {
  userAgent: string;
  timeoutMs?: number;
  maxBytes?: number;
}

function request(url: URL, opts: Required<FetchOptions>, signal: AbortSignal): Promise<{ redirect: string } | { html: string }> {
  return new Promise((resolve, reject) => {
    const failed = (e?: unknown) => reject(e instanceof PublicFetchError ? e : new PublicFetchError('fetch_failed', 'No he podido abrir esa web. Puede que esté caída o tarde demasiado.'));
    const req = (url.protocol === 'https:' ? https : http).request(url, {
      agent: false,
      signal,
      lookup: guardedLookup(),
      headers: {
        'user-agent': opts.userAgent,
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'es,en;q=0.5',
        'accept-encoding': 'gzip, deflate, br',
      },
    }, (res) => {
      const status = res.statusCode ?? 0;
      const drop = (e: PublicFetchError) => { res.destroy(); reject(e); };
      if (status >= 300 && status < 400) {
        const location = res.headers.location;
        res.destroy();
        return location ? resolve({ redirect: location }) : failed();
      }
      if (status < 200 || status >= 300) return drop(new PublicFetchError('fetch_failed', `La web respondió con un error (${status}).`));
      const type = res.headers['content-type'] ?? '';
      if (!type.includes('html')) return drop(new PublicFetchError('not_html', 'Esa dirección no es una página web.'));

      const encoding = res.headers['content-encoding'];
      const unzip = encoding === 'br' ? zlib.createBrotliDecompress() : encoding === 'gzip' ? zlib.createGunzip() : encoding === 'deflate' ? zlib.createInflate() : null;
      const body = unzip ? res.pipe(unzip) : res;
      const chunks: Buffer[] = [];
      let size = 0;
      const finish = () => {
        const bytes = Buffer.concat(chunks);
        const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 2048).toString('latin1'))?.[1] ?? 'utf-8';
        let decoder: TextDecoder;
        try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
        resolve({ html: decoder.decode(bytes) });
      };
      body.on('data', (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > opts.maxBytes) {
          // Una página enorme se lee hasta el tope: lo útil suele estar al principio.
          finish();
          res.destroy();
          return;
        }
        chunks.push(chunk);
      });
      body.on('end', finish);
      body.on('error', failed);
      res.on('error', failed);
    });
    req.on('error', failed);
    req.end();
  });
}

export async function fetchPublicPage(start: URL, options: FetchOptions): Promise<PublicPage> {
  const opts = { timeoutMs: 8_000, maxBytes: 1_500_000, ...options };
  const signal = AbortSignal.timeout(opts.timeoutMs);
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await request(url, opts, signal);
    if ('html' in res) return { url, html: res.html };
    let next: URL;
    try { next = new URL(res.redirect, url); } catch { throw new PublicFetchError('fetch_failed', 'La web redirige a ninguna parte.'); }
    url = normalizePublicUrl(next.toString());
  }
  throw new PublicFetchError('fetch_failed', 'La web redirige demasiadas veces.');
}
