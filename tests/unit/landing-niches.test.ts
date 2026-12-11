/**
 * Regression tests for the public landing niche cards (app/page.tsx).
 *
 * Two defects motivated these tests (T00/T01, plan 2026-09-20-produccion-internacional):
 *
 *  1. `app/page.tsx` referenced the identifiers `BarberIcon` and `HybridIcon`, which are
 *     not imported anywhere in the file. That is TS2304 and it broke `next build`
 *     outright, so no release artifact could be produced.
 *
 *  2. The same entries paired clinic ShopType ids (DENTAL_CLINIC, AESTHETIC_CENTER,
 *     THERAPY_CENTER) with barbershop copy inherited from the Domicita baseline
 *     ("Barbería", "Salón de belleza", "Salón unisex"). A visitor clicking "Barbería"
 *     was silently onboarded as a dental clinic. IAEVA is a health/wellness product,
 *     so the niche labels must match the ShopType they submit.
 *
 * These assertions read the source file as text on purpose: app/page.tsx is a client
 * component with heavy import side effects, and the defect class we guard against is
 * precisely "a name is used but never defined", which a source-level check catches
 * without needing to render the page.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// La landing heredada se movió de `app/page.tsx` a `(marketing)/inicio` el 2026-10-11, al
// separar `app.iaeva.com` (solo la aplicación) de la landing de `iaeva.com`.
const PAGE_PATH = resolve(__dirname, '../../app/(marketing)/inicio/page.tsx');
const source = readFileSync(PAGE_PATH, 'utf8');

/** Extracts the `const niches = [ ... ];` literal from the page source. */
function extractNichesBlock(text: string): string {
  const start = text.indexOf('const niches = [');
  expect(start, 'app/page.tsx must declare a `niches` array').toBeGreaterThan(-1);
  const end = text.indexOf('];', start);
  expect(end, '`niches` array must be terminated').toBeGreaterThan(start);
  return text.slice(start, end + 2);
}

/** Collects the identifiers imported from lucide-react in the page source. */
function extractLucideImports(text: string): Set<string> {
  // Anchor on the closing brace that directly precedes `from "lucide-react"`, so an
  // earlier import block in the file cannot terminate the match prematurely.
  const match = text.match(/import\s*\{([^{}]*)\}\s*from\s*["']lucide-react["']/);
  expect(match, 'app/page.tsx must import icons from lucide-react').not.toBeNull();
  const names = (match as RegExpMatchArray)[1]
    .split(',')
    .map((entry) => entry.trim().split(/\s+as\s+/).pop()!.trim())
    .filter(Boolean);
  return new Set(names);
}

describe('landing page niche cards', () => {
  const nichesBlock = extractNichesBlock(source);
  const imported = extractLucideImports(source);

  it('references only icon identifiers that are actually imported', () => {
    const iconRefs = [...nichesBlock.matchAll(/icon:\s*([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);

    expect(iconRefs.length, 'each niche card must declare an icon').toBeGreaterThan(0);

    const undefinedIcons = iconRefs.filter((name) => !imported.has(name));
    expect(
      undefinedIcons,
      `niche icons must be imported; undefined identifiers break the build: ${undefinedIcons.join(', ')}`,
    ).toEqual([]);
  });

  it('never reintroduces the removed BarberIcon/HybridIcon identifiers', () => {
    expect(nichesBlock).not.toContain('BarberIcon');
    expect(nichesBlock).not.toContain('HybridIcon');
  });

  it('offers exactly the three supported clinic ShopType values', () => {
    const ids = [...nichesBlock.matchAll(/id:\s*'([A-Z_]+)'/g)].map((m) => m[1]);
    expect(ids).toEqual(['DENTAL_CLINIC', 'AESTHETIC_CENTER', 'THERAPY_CENTER']);
  });

  it('labels each niche with its health/wellness name, not barbershop copy', () => {
    // Pairs mirror components/onboarding/NicheSelector.tsx, which is the canonical
    // source of niche vocabulary used by the onboarding flow.
    const expectedPairs: Array<[string, string]> = [
      ['DENTAL_CLINIC', 'Clínica Dental'],
      ['AESTHETIC_CENTER', 'Centro de Estética'],
      ['THERAPY_CENTER', 'Centro de Terapia'],
    ];

    for (const [id, label] of expectedPairs) {
      const entry = nichesBlock
        .split('\n')
        .find((line) => line.includes(`id: '${id}'`));
      expect(entry, `niche ${id} must be present`).toBeDefined();
      expect(entry, `niche ${id} must be labelled "${label}"`).toContain(`name: '${label}'`);
    }
  });

  it('carries no leftover barbershop vocabulary in the niche cards', () => {
    // Domicita (barbershop) wording that must not appear in a health product's niches.
    const barbershopTerms = [
      'Barbería',
      'barberos',
      'Salón de belleza',
      'Salón unisex',
      'fades',
      'Fades',
      'grooming',
      'tintes',
    ];

    const leftovers = barbershopTerms.filter((term) => nichesBlock.includes(term));
    expect(
      leftovers,
      `niche cards still contain barbershop copy: ${leftovers.join(', ')}`,
    ).toEqual([]);
  });
});
