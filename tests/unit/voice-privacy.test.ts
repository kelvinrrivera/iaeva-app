/**
 * D-06 / DEF-031 — El audio del paciente no alimenta modelos de terceros.
 *
 * Deepgram participa **por defecto** en su «Model Improvement Program»: sin
 * `mip_opt_out`, retiene el audio y la transcripción para entrenar. Una nota de voz a una
 * clínica lleva el motivo de consulta dicho en voz alta, con tono incluido — es el dato
 * más sensible que maneja el producto.
 *
 * Estas pruebas leen el código fuente a propósito. Es la única forma de comprobar que el
 * parámetro sigue ahí: un `await` a la API real no se ejecuta en CI, y una prueba con mock
 * comprobaría el mock, no la llamada.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const FUENTE = readFileSync('lib/whatsapp/voice-transcriber.ts', 'utf8');

describe('retención cero en el proveedor de transcripción', () => {
  it('la llamada envía mip_opt_out', () => {
    // Sin esto, el audio de cada paciente entra en el entrenamiento de un tercero.
    expect(FUENTE).toMatch(/mip_opt_out:\s*true/);
  });

  it('el parámetro está en la llamada de transcripción, no en un comentario suelto', () => {
    const llamada = FUENTE.slice(
      FUENTE.indexOf('transcribeFile('),
      FUENTE.indexOf('});', FUENTE.indexOf('transcribeFile(')),
    );
    expect(llamada).toMatch(/mip_opt_out:\s*true/);
  });

  it('el audio no se persiste en ningún almacén', () => {
    // El buffer vive en memoria y se descarta. Si alguien añade un guardado «para
    // depurar», esta prueba lo detecta: `raw_audio` tendría entonces algo que borrar, y
    // la evaluación de riesgo del proveedor cambiaría.
    expect(FUENTE).not.toMatch(/writeFile|createWriteStream|\.upload\(|storage\.from/);
  });

  it('la transcripción nunca se registra sin redactar', () => {
    // DEF-006: 100 caracteres de una nota de voz a una clínica ya revelan el motivo de
    // consulta. El log actual imprime solo la longitud, vía `redactText`.
    const logs = FUENTE.match(/console\.(log|warn|error)\([^)]*\)/g) ?? [];

    for (const l of logs) {
      // Si un log menciona la transcripción, debe pasarla por el redactor.
      if (/\btranscript\b/.test(l)) {
        expect(l).toMatch(/redactText\(/);
      }
      // Y nunca un prefijo: recortar a N caracteres fue justo el defecto de DEF-006.
      expect(l).not.toMatch(/\.slice\(0,\s*\d+\)/);
      expect(l).not.toMatch(/\.substring\(/);
    }
  });
});
