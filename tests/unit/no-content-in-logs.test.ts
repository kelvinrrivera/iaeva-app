/**
 * DEF-006 / DEF-035 — Ningún log recorta contenido de paciente.
 *
 * DEF-006 corrigió un `slice(0, 100)` de la transcripción en `voice-transcriber.ts`.
 * Meses después, DEF-035 encontró **el mismo patrón con 80 caracteres** en el webhook: la
 * corrección se aplicó donde se encontró el problema, no donde podía repetirse.
 *
 * Esta prueba mira **todo el código**, no un fichero. Un defecto de categoría necesita una
 * comprobación de categoría.
 *
 * ## Por qué un prefijo es tan peligroso como el texto entero
 *
 * «Solo los primeros 80 caracteres» suena prudente. No lo es: *«hola, quería una cita
 * porque llevo tres días con un dolor en el pecho que»* son 76. El motivo de consulta cabe
 * de sobra en un prefijo, y es el dato que no debe salir.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/** Variables cuyo contenido es del paciente. */
const PATIENT_CONTENT = /\b(transcript|messageText|message\.text|body|content|answer|notes)\b/i;

/** Llamadas de registro. */
const LOG_CALL = /(?:console\.(?:log|warn|error|info|debug)|log\.(?:info|warn|error|debug))\([^;]*?\)/g;

describe('ningún log recorta contenido de paciente', () => {
  const archivos = [...walk('lib'), ...walk('app')];

  it('no hay `.slice(0, N)` ni `.substring(0, N)` sobre contenido dentro de un log', () => {
    const infracciones: string[] = [];

    for (const f of archivos) {
      const src = readFileSync(f, 'utf8');

      for (const call of src.match(LOG_CALL) ?? []) {
        const recorta = /\.(slice|substring)\(\s*0\s*,\s*\d+/.test(call);
        if (!recorta) continue;
        if (!PATIENT_CONTENT.test(call)) continue;

        infracciones.push(`${f}: ${call.slice(0, 110)}`);
      }
    }

    expect(
      infracciones,
      'Un prefijo del contenido sigue siendo contenido. Registra la longitud, ' +
      'o usa `redactText`:\n' + infracciones.join('\n'),
    ).toEqual([]);
  });

  it('la comprobación reconoce el patrón que detecta', () => {
    // Sin esto, la prueba podría pasar por no haber sabido buscar.
    const ejemplo = `log.info('[Meta] transcribed', { preview: transcript.substring(0, 80) })`;
    const call = ejemplo.match(LOG_CALL)?.[0] ?? '';

    expect(call).toBeTruthy();
    expect(/\.(slice|substring)\(\s*0\s*,\s*\d+/.test(call)).toBe(true);
    expect(PATIENT_CONTENT.test(call)).toBe(true);
  });

  it('no marca un recorte de identificador, que no es contenido', () => {
    // Un `shopId.slice(0, 8)` en un log es legítimo y no debe dar falso positivo.
    const ejemplo = `console.log('shop', { id: shopId.slice(0, 8) })`;
    const call = ejemplo.match(LOG_CALL)?.[0] ?? '';

    expect(PATIENT_CONTENT.test(call)).toBe(false);
  });
});
