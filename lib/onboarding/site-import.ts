/**
 * Importar servicios desde la web de la clínica durante el alta.
 *
 * La clínica pega la dirección de su web y IAEVA lee la página y propone sus servicios,
 * con precio y duración si la web los dice. La persona revisa la lista antes de guardar:
 * nada se crea solo.
 *
 * Seguridad: la URL la escribe un usuario, así que el servidor la pide con cuidado (SSRF):
 * solo http(s), solo direcciones públicas (se resuelve el DNS y se rechazan las privadas,
 * también en cada redirección), 8 s y 1,5 MB como máximo.
 */

import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { generateText, Output } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';
import { DEFAULT_MODEL } from '@/lib/gemini';

const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;

export class ImportError extends Error {
  constructor(public code: 'invalid_url' | 'blocked' | 'fetch_failed' | 'not_html' | 'empty' | 'extract_failed', message: string) {
    super(message);
  }
}

/** ¿Es una dirección IP privada, de bucle o reservada? Pura. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  if (v6 === '::1' || v6 === '::') return true;
  if (v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80')) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  return mapped ? isPrivateAddress(mapped[1]) : false;
}

/** Normaliza lo que escribe la persona («clinicasol.com» → https://clinicasol.com/). */
export function normalizeSiteUrl(raw: string): URL {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw new ImportError('invalid_url', 'Esa dirección no parece una web. Escríbela como clinicasol.com');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ImportError('invalid_url', 'Solo se pueden leer webs (http o https).');
  if (url.username || url.password) throw new ImportError('invalid_url', 'La dirección no puede llevar usuario ni contraseña.');
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.')) {
    throw new ImportError('blocked', 'Esa dirección no es una web pública.');
  }
  return url;
}

async function assertPublicHost(url: URL): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addresses.length) throw new ImportError('fetch_failed', 'No encuentro esa web. Revisa la dirección.');
  if (addresses.some((a) => isPrivateAddress(a.address))) throw new ImportError('blocked', 'Esa dirección no es una web pública.');
}

async function fetchPage(start: URL): Promise<string> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHost(url);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: 'manual',
        signal: ctrl.signal,
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; IAEVA-Onboarding/1.0)', accept: 'text/html,application/xhtml+xml' },
      });
    } catch {
      clearTimeout(timer);
      throw new ImportError('fetch_failed', 'No he podido abrir esa web. Puede que esté caída o tarde demasiado.');
    }
    if (res.status >= 300 && res.status < 400) {
      clearTimeout(timer);
      const next = res.headers.get('location');
      if (!next) throw new ImportError('fetch_failed', 'La web redirige a ninguna parte.');
      url = normalizeSiteUrl(new URL(next, url).toString());
      continue;
    }
    if (!res.ok) {
      clearTimeout(timer);
      throw new ImportError('fetch_failed', `La web respondió con un error (${res.status}).`);
    }
    if (!(res.headers.get('content-type') ?? '').includes('html')) {
      clearTimeout(timer);
      throw new ImportError('not_html', 'Esa dirección no es una página web.');
    }
    const reader = res.body?.getReader();
    if (!reader) { clearTimeout(timer); throw new ImportError('fetch_failed', 'La web no devolvió contenido.'); }
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) { await reader.cancel(); break; }
        chunks.push(value);
      }
    } finally {
      clearTimeout(timer);
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
  }
  throw new ImportError('fetch_failed', 'La web redirige demasiadas veces.');
}

/** HTML → texto legible, sin scripts ni estilos. Pura. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)\s*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&euro;/g, '€').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(0, 30_000);
}

const ServiceSchema = z.object({
  services: z.array(z.object({
    name: z.string().min(2).max(80),
    price: z.number().nonnegative().nullable().describe('Precio en unidades de la moneda, solo si la web lo dice'),
    durationMinutes: z.number().int().min(5).max(480).nullable().describe('Solo si la web lo dice'),
    description: z.string().max(200).nullable(),
  })).max(40),
});

export type ImportedService = z.infer<typeof ServiceSchema>['services'][number];

export async function importServicesFromSite(rawUrl: string): Promise<{ url: string; services: ImportedService[] }> {
  const url = normalizeSiteUrl(rawUrl);
  const text = htmlToText(await fetchPage(url));
  if (text.length < 80) throw new ImportError('empty', 'La página casi no tiene texto (puede que se cargue con JavaScript). Añade los servicios a mano.');

  const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
  try {
    const { output } = await generateText({
      model: openai(DEFAULT_MODEL),
      output: Output.object({ schema: ServiceSchema }),
      system: [
        'Extraes los servicios o tratamientos que ofrece una clínica de salud o bienestar a partir del texto de su web.',
        'Solo servicios que aparezcan en el texto. No inventes ninguno.',
        'Precio y duración: solo si el texto los dice para ese servicio; si no, null. No estimes.',
        'Si hay un rango de precios («desde 50»), usa el número que aparece. Nombres cortos, como los diría la clínica.',
        'Ignora menús, avisos legales, entradas de blog y productos que no sean citas.',
      ].join('\n'),
      prompt: `Texto de ${url.hostname}:\n\n${text}`,
    });
    const seen = new Set<string>();
    const services = output.services.filter((s) => {
      const k = s.name.trim().toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    return { url: url.toString(), services };
  } catch {
    throw new ImportError('extract_failed', 'No he podido leer los servicios de esa web. Añádelos a mano.');
  }
}
