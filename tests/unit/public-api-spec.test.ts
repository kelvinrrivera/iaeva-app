/**
 * La documentación de la API (`lib/public-api/spec.ts`) y las rutas reales deben coincidir:
 * una ruta documentada que no existe, o un método que no exporta, es un contrato roto.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ENDPOINTS, buildOpenApi } from '@/lib/public-api/spec';
import { generateApiKey, hashApiKey, looksLikeApiKey } from '@/lib/public-api/keys';
import { parseApiDateTime, toZonedIso } from '@/lib/time/zoned';

const root = path.resolve(__dirname, '../..');

describe('especificación de la API pública', () => {
  it.each(ENDPOINTS.map((e) => [e.method, e.path] as const))('%s %s existe y exporta el método', (method, p) => {
    const file = path.join(root, 'app/api/v1', p.replace(/\{id\}/g, '[id]'), 'route.ts');
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toMatch(new RegExp(`export const ${method}\\b`));
  });

  it('el OpenAPI generado es coherente', () => {
    const doc = buildOpenApi();
    expect(doc.openapi).toBe('3.1.0');
    const ops = Object.values(doc.paths).flatMap((m) => Object.values(m));
    expect(ops).toHaveLength(ENDPOINTS.length);
    const ids = ENDPOINTS.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('claves', () => {
  it('formato, unicidad y hash', () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(looksLikeApiKey(a.key)).toBe(true);
    expect(a.key).not.toBe(b.key);
    expect(a.prefix).toBe(a.key.slice(0, 13));
    expect(a.hash).toBe(hashApiKey(a.key));
    expect(a.hash).not.toContain(a.key.slice(9));
  });
});

describe('horas de la API', () => {
  it('sin desfase es hora local de la clínica; con desfase se respeta', () => {
    const local = parseApiDateTime('2027-01-12T10:00:00', 'Europe/Madrid')!;
    expect(local.toISOString()).toBe('2027-01-12T09:00:00.000Z');
    const explicit = parseApiDateTime('2027-01-12T10:00:00-04:00', 'Europe/Madrid')!;
    expect(explicit.toISOString()).toBe('2027-01-12T14:00:00.000Z');
    expect(toZonedIso(explicit, 'Europe/Madrid')).toBe('2027-01-12T15:00:00+01:00');
    expect(parseApiDateTime('12/01/2027 10:00', 'Europe/Madrid')).toBeNull();
    expect(parseApiDateTime('2027-01-12T25:00:00', 'Europe/Madrid')).toBeNull();
  });
});
