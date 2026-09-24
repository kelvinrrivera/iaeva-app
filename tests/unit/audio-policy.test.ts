/**
 * T26 — Política de ingesta de audio.
 *
 * Tres fallos concretos que la implementación anterior tenía, y que estas pruebas fijan:
 *
 *  1. **`language: 'es'` para todos.** Una frase en criollo producía una transcripción
 *     castellana plausible y equivocada — peor que un error visible, porque el agente la
 *     trata como si fuera lo que la persona dijo.
 *  2. **Sin límite de tamaño.** `arrayBuffer()` carga todo en memoria.
 *  3. **Confianza inventada.** Un número que el proveedor no entrega se propaga a
 *     decisiones que lo tratan como medido.
 */

import { describe, it, expect } from 'vitest';
import {
  acceptAudio,
  transcriptionLanguage,
  requiresWrittenConfirmation,
  containsCriticalData,
  confirmationPrompt,
  rejectionMessage,
  MAX_AUDIO_BYTES,
  MAX_AUDIO_SECONDS,
  CONFIDENCE_THRESHOLD,
} from '@/lib/audio/policy';

describe('T26 — qué audio se acepta', () => {
  it('acepta OGG/Opus, que es lo que envía WhatsApp', () => {
    expect(acceptAudio({ byteLength: 50_000, mimeType: 'audio/ogg' }).ok).toBe(true);
  });

  it('acepta un tipo con parámetros de códec', () => {
    // WhatsApp envía `audio/ogg; codecs=opus`.
    expect(acceptAudio({ byteLength: 50_000, mimeType: 'audio/ogg; codecs=opus' }).ok).toBe(true);
  });

  it('rechaza un audio enorme', () => {
    const r = acceptAudio({ byteLength: MAX_AUDIO_BYTES + 1, mimeType: 'audio/ogg' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('TOO_LARGE');
  });

  it('rechaza un audio vacío', () => {
    const r = acceptAudio({ byteLength: 0, mimeType: 'audio/ogg' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('EMPTY');
  });

  it('rechaza un formato no reconocido en vez de intentarlo', () => {
    // El proveedor devolvería basura o un error; en el primer caso no se distingue de una
    // transcripción real.
    const r = acceptAudio({ byteLength: 50_000, mimeType: 'application/pdf' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('UNSUPPORTED_FORMAT');
  });

  it('rechaza un audio demasiado largo', () => {
    const r = acceptAudio({
      byteLength: 50_000, mimeType: 'audio/ogg',
      durationSeconds: MAX_AUDIO_SECONDS + 1,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('TOO_LONG');
  });

  it('sin duración informada no rechaza por duración', () => {
    // No saber la duración no es saber que es larga.
    expect(acceptAudio({
      byteLength: 50_000, mimeType: 'audio/ogg', durationSeconds: null,
    }).ok).toBe(true);
  });
});

describe('T26 — el idioma no se fija a «es» para todos', () => {
  it('con un solo idioma declarado, se indica', () => {
    // Más preciso que detectar cuando solo hay una opción.
    expect(transcriptionLanguage(['es-DO'])).toBe('es-DO');
  });

  it('con varios idiomas, detección automática', () => {
    // Forzar uno sería elegir por el paciente. Habitual en clínicas con pacientes
    // migrantes.
    expect(transcriptionLanguage(['es', 'ht'])).toBeNull();
  });

  it('sin idiomas declarados, el del producto', () => {
    expect(transcriptionLanguage([])).toBe('es');
    expect(transcriptionLanguage(null)).toBe('es');
  });
});

describe('T26 — la confianza no se inventa', () => {
  it('sin confianza informada, se confirma por escrito', () => {
    // No saber no es saber que está bien.
    expect(requiresWrittenConfirmation({ text: 'quiero una cita', confidence: null })).toBe(true);
  });

  it('por debajo del umbral, se confirma', () => {
    expect(requiresWrittenConfirmation({
      text: 'quiero una cita', confidence: CONFIDENCE_THRESHOLD - 0.01,
    })).toBe(true);
  });

  it('con confianza alta y texto sin datos críticos, no hace falta', () => {
    // Confirmar siempre entrena a la gente a decir «sí» sin leer.
    expect(requiresWrittenConfirmation({
      text: 'hola quiero información', confidence: 0.95,
    })).toBe(false);
  });
});

describe('T26 — datos cuya mala transcripción cambia la acción', () => {
  it('una negación exige confirmación aunque la confianza sea alta', () => {
    // «no canceles mi cita» mal transcrito se convierte en «cancela mi cita», y el
    // resultado suena perfectamente correcto.
    expect(requiresWrittenConfirmation({
      text: 'no canceles mi cita del jueves', confidence: 0.98,
    })).toBe(true);
  });

  it('reconoce negaciones', () => {
    for (const t of ['no canceles', 'nunca los martes', 'tampoco el jueves']) {
      expect(containsCriticalData(t), t).toBe(true);
    }
  });

  it('reconoce horas', () => {
    expect(containsCriticalData('a las 10:30 por favor')).toBe(true);
  });

  it('reconoce días de la semana', () => {
    for (const d of ['el jueves', 'el miércoles', 'el sábado']) {
      expect(containsCriticalData(d), d).toBe(true);
    }
  });

  it('reconoce fechas y referencias relativas', () => {
    expect(containsCriticalData('el 15 de marzo')).toBe(true);
    expect(containsCriticalData('mañana si puede ser')).toBe(true);
  });

  it('un saludo no contiene datos críticos', () => {
    expect(containsCriticalData('hola buenos días')).toBe(false);
    expect(containsCriticalData('gracias')).toBe(false);
  });
});

describe('T26 — la confirmación repite lo transcrito sin arreglarlo', () => {
  it('cita el texto tal cual', () => {
    // Una paráfrasis «corregida» esconde justo el error que se quiere detectar.
    const transcrito = 'quiero cita el jueve a las dies';
    expect(confirmationPrompt(transcrito)).toContain(transcrito);
  });

  it('ofrece la vía escrita como alternativa', () => {
    expect(confirmationPrompt('algo')).toMatch(/texto|escrib/i);
  });
});

describe('T26 — el rechazo no culpa a la persona', () => {
  it('ofrece una alternativa en cada caso', () => {
    for (const r of ['TOO_LARGE', 'TOO_LONG', 'UNSUPPORTED_FORMAT', 'EMPTY'] as const) {
      const m = rejectionMessage(r);
      expect(m, r).toMatch(/escrib|intent/i);
      // Nada de «formato inválido» ni jerga técnica.
      expect(m).not.toMatch(/error|inv[aá]lido|fall/i);
    }
  });
});
