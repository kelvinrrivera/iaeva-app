/**
 * Ausencia de vocabulario de barbería en la interfaz (DEF-010).
 *
 * IAEVA es un fork de Domicita, un producto de barberías. El pivote a salud y bienestar
 * dejó copy heredado repartido por landing, dashboard, guía y prompts del agente:
 * «Barberías · Salones · Unisex» en el eslogan, una demo animada con «Barbería El Compa»
 * y «Fade + Barba · RD$800», testimonios firmados por barberos, y ejemplos de servicios
 * como «Corte Degradado» en los formularios.
 *
 * Por qué es un defecto y no un detalle estético: una clínica dental que ve «Fade + Barba»
 * en la demo del producto no se cree el producto. Y el prompt del agente llegaba a sugerir
 * al modelo términos como «fade» o «barba» como ejemplos de servicio, lo que podía acabar
 * en un mensaje real a un paciente.
 *
 * Esta prueba recorre el código de interfaz y falla si reaparece ese vocabulario. Excluye
 * a propósito:
 *
 *  - las clases de animación de Tailwind (`animate-fade-in`, `fade-in`), que no tienen
 *    relación con el nicho;
 *  - los módulos de aislamiento, donde «barbershop» aparece como *denylist* de Domicita y
 *    debe seguir ahí;
 *  - los documentos de `docs/`, que registran el histórico de defectos.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';

const ROOT = resolve(__dirname, '../..');

/** Directorios de interfaz que debe recorrer la auditoría. */
const SCAN_DIRS = ['app', 'components', 'contexts', 'hooks', 'lib'];

/** Ficheros donde el término es legítimo y debe conservarse. */
const ALLOWED_FILES = new Set([
  // La denylist de aislamiento tiene que nombrar el proyecto ajeno.
  'lib/security/account-isolation.ts',
  // Acepta identificadores heredados de shops antiguos.
  'lib/admin-auth.ts',
]);

/** Términos de barbería que no deben aparecer en la interfaz. */
const FORBIDDEN = [
  'barbería', 'barberia', 'barbero', 'barber',
  'peluquería', 'peluquero',
  'salón unisex', 'salon unisex',
  'fade + barba', 'corte degradado', 'corte clásico',
  'el compa',
  // Restos retirados el 2026-12-13: la cola de walk-ins, la tarjeta de sellos y el
  // «fiado» de barbería.
  'walk-in', 'walkin', 'cola del día', 'cola de espera',
  'corte de cabello', 'corte de pelo', '💈', '✂',
  'fía ', 'fiado', 'programa de lealtad', 'programa de fidelidad',
];

/** Coincidencias que NO son del nicho: animaciones de Tailwind. */
const CSS_NOISE = /(animate-)?fade-in|fade-out|slide-in|zoom-in|fade\b(?=[^a-z])/i;

function walk(dir: string, acc: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, acc);
    else if (/\.tsx?$/.test(entry)) acc.push(full);
  }
  return acc;
}

const files = SCAN_DIRS.flatMap((d) => walk(resolve(ROOT, d)));

describe('la interfaz no contiene vocabulario de barbería', () => {
  it('encuentra ficheros que auditar', () => {
    // Si el recorrido no encuentra nada, la prueba pasaría sin comprobar nada.
    expect(files.length).toBeGreaterThan(50);
  });

  it('ningún fichero de interfaz menciona barbería, barbero ni peluquería', () => {
    const offenders: string[] = [];

    for (const file of files) {
      const rel = file.slice(ROOT.length + 1);
      if (ALLOWED_FILES.has(rel)) continue;

      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        const lower = line.toLowerCase();
        for (const term of FORBIDDEN) {
          if (!lower.includes(term)) continue;
          // Las clases de animación contienen "fade" pero no son del nicho.
          if (CSS_NOISE.test(line) && !/barber|peluquer|compa|unisex|degradado/i.test(line)) continue;
          // Los comentarios que documentan el defecto corregido pueden nombrarlo.
          if (/DEF-0\d\d|denylist|Domicita|retirada en el pivote|testimonios anteriores|«walkins»|se llamaba/i.test(line)) continue;
          offenders.push(`${rel}:${i + 1} → ${line.trim().slice(0, 90)}`);
          break;
        }
      });
    }

    expect(
      offenders,
      `copy de barbería encontrado:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it('el prompt del agente no sugiere servicios de barbería al modelo', () => {
    // Lo más delicado: estos ejemplos podían acabar en un mensaje real a un paciente.
    const promptFiles = [
      'lib/whatsapp/agent/system-prompt.ts',
      'lib/whatsapp/agent/tools.ts',
    ];

    for (const rel of promptFiles) {
      const source = readFileSync(resolve(ROOT, rel), 'utf8').toLowerCase();
      for (const term of ['"fade"', 'un fade', 'corte clásico', 'barba"']) {
        expect(source, `${rel} sugiere "${term}" como ejemplo de servicio`)
          .not.toContain(term);
      }
    }
  });
});
