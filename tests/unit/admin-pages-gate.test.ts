/**
 * Cada página de servidor de /admin comprueba al propietario por sí misma. El layout no
 * protege: con la cabecera Next-Router-State-Tree, Next sirve solo la página y el layout no
 * se ejecuta. Así se podía leer el listado de clínicas sin sesión (2026-12-25).
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const pages = readdirSync('app/admin', { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('page.tsx'))
  .map((f) => join('app/admin', f))
  .filter((f) => !/^['"]use client['"]/m.test(readFileSync(f, 'utf8')));

describe('páginas de /admin', () => {
  it('se encuentran', () => expect(pages.length).toBeGreaterThan(10));
  it.each(pages)('%s exige al propietario antes de nada', (file) => {
    const body = readFileSync(file, 'utf8').split(/export default async function[^\n]*\{\n/)[1];
    expect(body?.trimStart().startsWith('await requireOwnerPage();')).toBe(true);
  });
});
