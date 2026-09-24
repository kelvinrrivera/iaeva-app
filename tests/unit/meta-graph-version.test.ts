/**
 * T16 — Versión única de la Graph API.
 *
 * Había `v21.0` cableada en `voice-transcriber.ts` mientras el resto del código usaba
 * `v22.0`. Meta retira versiones con aviso previo; un literal disperso deja de funcionar
 * sin que nadie relacione el fallo con una fecha anunciada meses antes — y el síntoma
 * («las notas de voz no se transcriben») no apunta a la causa.
 *
 * Esta prueba lee el código fuente a propósito: es la única forma de comprobar que no ha
 * reaparecido una segunda versión.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { GRAPH_VERSION } from '@/lib/whatsapp/meta-graph';

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

describe('versión de la Graph API', () => {
  it('solo existe una versión en todo el código', () => {
    const archivos = [...walk('lib'), ...walk('app')];
    const versiones = new Set<string>();

    for (const f of archivos) {
      const contenido = readFileSync(f, 'utf8');
      for (const m of contenido.matchAll(/graph\.facebook\.com\/(v\d+\.\d+)/g)) {
        versiones.add(m[1]);
      }
    }

    expect([...versiones]).toEqual([GRAPH_VERSION]);
  });

  it('la constante tiene forma de versión de Meta', () => {
    expect(GRAPH_VERSION).toMatch(/^v\d+\.\d+$/);
  });
});
