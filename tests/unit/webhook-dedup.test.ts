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

const processor = readFileSync(
  resolve(__dirname, '../../lib/whatsapp/inbound-processor.ts'),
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

  // T15: el procesamiento (transcribir, modelo, envío) se extrajo a
  // `lib/whatsapp/inbound-processor.ts` para que el cron pueda reutilizarlo. La ruta solo
  // llama a `processInboundMessage`, así que el orden que importa es ese: registrar el
  // evento antes de procesar.
  //
  // Ojo con `at()`: devuelve Infinity si el patrón no aparece, y `x < Infinity` pasa
  // siempre. Por eso se exige primero que la llamada esté, y que el trabajo lento NO esté
  // en la ruta — si alguien lo devolviera aquí, estas comprobaciones lo verían.

  it('la ruta delega el procesamiento y no transcribe ni llama al modelo por su cuenta', () => {
    expect(source).toMatch(/processInboundMessage\s*\(/);
    expect(source).not.toMatch(/transcribeMetaVoiceNote\s*\(/);
    expect(source).not.toMatch(/handleMessage\s*\(/);
    expect(source).not.toMatch(/sendWhatsAppMessage\s*\(/);
  });

  it('deduplica ANTES de procesar', () => {
    // La llamada que lleva clave de deduplicación (`eventId`) es la que tiene que ir antes.
    // La rama sin `message.id` procesa sin registrar, a propósito: no hay clave posible.
    const registro = at(/recordInboundEvent\(db/);
    const procesoConEvento = source.indexOf('processInboundMessage', registro);
    expect(registro).toBeLessThan(Number.POSITIVE_INFINITY);
    expect(procesoConEvento).toBeGreaterThan(registro);
  });

  it('el procesador hace el trabajo lento: audio, modelo y envío', () => {
    expect(processor).toMatch(/transcribeMetaVoiceNote\s*\(/);
    expect(processor).toMatch(/handleMessage\s*\(/);
    expect(processor).toMatch(/sendWhatsAppMessage\s*\(/);
    // Y no deduplica por su cuenta: eso es de quien llama, o el cron se deduplicaría
    // contra el propio evento que está reprocesando.
    expect(processor).not.toContain('recordInboundEvent');
  });

  it('registra el evento ya reclamado y con su contenido', () => {
    // Sin contenido no hay con qué reprocesar; sin reclamar, el cron podría tomarlo
    // mientras la petición sigue trabajando y responder dos veces.
    const call = source.match(/recordInboundEvent\([\s\S]{0,600}?\}\)/)?.[0] ?? '';
    expect(call).toMatch(/payload:\s*value/);
    expect(call).toMatch(/claimFor:/);
  });

  it('cierra el evento: completado si sale bien, fallido si lanza', () => {
    expect(source).toMatch(/completeInboundEvent\(db/);
    expect(source).toMatch(/catch[\s\S]{0,400}failInboundEvent\(db/);
  });

  it('el límite de la función queda por debajo del lease de 2 minutos', () => {
    const m = source.match(/export const maxDuration\s*=\s*(\d+)/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeLessThan(120);
  });

  it('la clave de deduplicación incluye el tenant', () => {
    // Dos clínicas pueden recibir identificadores que colisionen.
    const call = source.match(/recordInboundEvent\([\s\S]{0,600}?\}\)/)?.[0] ?? '';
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
