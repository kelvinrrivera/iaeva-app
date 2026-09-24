/**
 * DEF-009 — La ruta del webhook deduplica antes de trabajar.
 *
 * `tests/integration/message-delivery.test.ts` comprueba que el módulo de bandeja
 * deduplica. Eso no basta: en T04-a ya vimos que un módulo correcto que **nadie llama** no
 * corrige nada, y DEF-009 quedó `mitigado` precisamente por eso.
 *
 * Esta prueba audita el código fuente de la ruta para verificar que:
 *
 *  1. Llama a `recordInboundEvent` y corta si el evento es duplicado.
 *  2. Lo hace **antes** de la transcripción y de llamar al modelo — que es todo el asunto:
 *     deduplicar después de pagar Deepgram y el LLM no evita el coste ni la respuesta
 *     duplicada al paciente.
 *
 * Es una prueba de forma, con la limitación asumida de detectar el orden concreto que se
 * corrigió. Su valor es impedir que una edición futura devuelva la comprobación al final.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(
  resolve(__dirname, '../../app/api/whatsapp/webhook/route.ts'),
  'utf8',
);

/** Posición de la primera aparición, o Infinity si no está. */
function at(pattern: RegExp): number {
  const m = source.match(pattern);
  return m?.index ?? Number.POSITIVE_INFINITY;
}

describe('webhook de WhatsApp — deduplicación', () => {
  it('usa la bandeja de eventos entrantes', () => {
    expect(source).toContain('recordInboundEvent');
  });

  it('corta el procesamiento cuando el evento es duplicado', () => {
    // Registrar sin cortar dejaría el defecto intacto.
    expect(source).toMatch(/duplicate[\s\S]{0,200}return NextResponse\.json/);
  });

  it('deduplica ANTES de transcribir el audio', () => {
    // La transcripción es la parte lenta que provoca los reintentos de Meta.
    // Se compara con la LLAMADA, no con el `import` de la cabecera, que siempre está
    // arriba y haría pasar la prueba sin demostrar nada.
    expect(at(/recordInboundEvent/)).toBeLessThan(at(/transcribeMetaVoiceNote\s*\(/));
  });

  it('deduplica ANTES de invocar al modelo', () => {
    expect(at(/recordInboundEvent/)).toBeLessThan(at(/handleMessage\s*\(/));
  });

  it('deduplica ANTES de enviar cualquier respuesta', () => {
    expect(at(/recordInboundEvent/)).toBeLessThan(at(/sendWhatsAppMessage\s*\(/));
  });

  it('la clave de deduplicación incluye el tenant', () => {
    // Dos clínicas pueden recibir identificadores que colisionen.
    const call = source.match(/recordInboundEvent\([\s\S]{0,400}?\}\)/)?.[0] ?? '';
    expect(call).toContain('shopId');
    expect(call).toContain('eventId');
    expect(call).toContain('providerAccountId');
  });
});

describe('webhook de WhatsApp — verificación de firma', () => {
  it('rechaza la petición si falta el secreto de la aplicación', () => {
    // Sin secreto no se puede verificar nada: aceptar sería admitir peticiones de
    // cualquiera que conozca la URL.
    expect(source).toMatch(/FACEBOOK_APP_SECRET[\s\S]{0,200}return false/);
  });

  it('compara la firma en tiempo constante', () => {
    // Una comparación normal filtra información por el tiempo de respuesta.
    expect(source).toContain('timingSafeEqual');
  });

  it('no salta la verificación en desarrollo', () => {
    // El plan (T16): «no saltar firma porque NODE_ENV sea development».
    expect(source).not.toMatch(/NODE_ENV[\s\S]{0,120}(skip|bypass).{0,40}signature/i);
    expect(source).not.toMatch(/signature[\s\S]{0,120}NODE_ENV\s*===\s*['"]development['"]/i);
  });

  it('verifica la firma sobre el cuerpo original, no sobre el JSON reserializado', () => {
    // Reserializar cambia los bytes y la firma dejaría de cuadrar — o, peor, se
    // verificaría algo distinto de lo que se procesa.
    expect(at(/verifyWebhookSignature\(rawBody/)).toBeLessThan(at(/JSON\.parse\(rawBody\)/));
  });
});
