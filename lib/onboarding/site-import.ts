/**
 * Importar servicios desde la web de la clínica durante el alta.
 *
 * La clínica pega la dirección de su web y IAEVA lee la página y propone sus servicios,
 * con precio y duración si la web los dice. La persona revisa la lista antes de guardar:
 * nada se crea solo.
 *
 * Seguridad: la URL la escribe un usuario, así que se lee con `lib/net/public-fetch` (SSRF).
 */

import { generateText, Output } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';
import { DEFAULT_MODEL } from '@/lib/gemini';
import { fetchPublicPage, isPrivateAddress, normalizePublicUrl, PublicFetchError, type PublicFetchCode } from '@/lib/net/public-fetch';

export { isPrivateAddress };

export class ImportError extends Error {
  constructor(public code: PublicFetchCode | 'empty' | 'extract_failed', message: string) {
    super(message);
  }
}

const asImportError = (e: unknown): never => {
  throw e instanceof PublicFetchError ? new ImportError(e.code, e.message) : e;
};

export function normalizeSiteUrl(raw: string): URL {
  try {
    return normalizePublicUrl(raw);
  } catch (e) {
    return asImportError(e);
  }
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
  const page = await fetchPublicPage(url, { userAgent: 'Mozilla/5.0 (compatible; IAEVA-Onboarding/1.0)' }).catch(asImportError);
  const text = htmlToText(page.html);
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
