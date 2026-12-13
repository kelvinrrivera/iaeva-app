/**
 * Claves de la API pública.
 *
 * Formato: `iaeva_sk_` + 40 caracteres base62. Solo se guarda el SHA-256: la clave se
 * muestra una vez al crearla y no se puede recuperar. El prefijo (los primeros 13
 * caracteres) se guarda en claro para que la clínica sepa cuál es cuál en el panel.
 *
 * SHA-256 sin sal es suficiente aquí: la clave tiene ~238 bits de entropía, así que no hay
 * diccionario que atacar, y un hash rápido permite buscar por igualdad en cada petición.
 */

import { createHash, randomBytes } from 'crypto';

export const API_KEY_PREFIX = 'iaeva_sk_';
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export const API_SCOPES = ['read', 'write'] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

export function generateApiKey(): { key: string; prefix: string; hash: string } {
  // Rechazo de los bytes ≥ 248 para no sesgar el alfabeto (248 = 62 × 4).
  let body = '';
  while (body.length < 40) {
    for (const b of randomBytes(48)) {
      if (b < 248 && body.length < 40) body += ALPHABET[b % 62];
    }
  }
  const key = API_KEY_PREFIX + body;
  return { key, prefix: key.slice(0, 13), hash: hashApiKey(key) };
}

/** ¿Tiene forma de clave? Evita consultar la base con basura. */
export function looksLikeApiKey(value: string): boolean {
  return /^iaeva_sk_[0-9A-Za-z]{40}$/.test(value);
}

export function normalizeScopes(input: unknown): ApiScope[] | null {
  if (input === undefined) return ['read', 'write'];
  if (!Array.isArray(input) || input.length === 0) return null;
  const out = new Set<ApiScope>();
  for (const s of input) {
    if (!API_SCOPES.includes(s as ApiScope)) return null;
    out.add(s as ApiScope);
  }
  return [...out];
}
