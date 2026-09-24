/**
 * T06 — Redacción de datos personales en registros (DEF-006).
 *
 * El plan es explícito: «Quitar transcripciones, teléfonos, correos, cuerpos de mensajes y
 * tokens de logs» (02-IMPLEMENTACION, T06).
 *
 * Dos casos encontrados en el código:
 *
 *   - `lib/whatsapp/voice-transcriber.ts` registraba **100 caracteres de la transcripción**
 *     de la nota de voz del paciente. Una nota de voz a una clínica puede contener el
 *     motivo de consulta, es decir, datos de salud.
 *   - `lib/whatsapp/agent/run.ts` registraba el **número de teléfono** del paciente en cada
 *     llamada al modelo.
 *
 * Un log no es un lugar neutro: se envía a Sentry, se retiene, y lo ven personas de soporte
 * que no tienen por qué acceder al contenido clínico.
 *
 * Estas pruebas cubren los ayudantes de redacción. Que se usen de verdad en el código se
 * comprueba en `tests/unit/logging-hygiene.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { redactPhone, redactText, redactForLog } from '@/lib/privacy/redaction';

describe('redactPhone', () => {
  it('conserva solo los últimos dígitos, suficientes para correlacionar', () => {
    // Soporte necesita distinguir conversaciones; no necesita el número completo.
    expect(redactPhone('+18095551234')).toBe('***1234');
  });

  it('no deja ningún dígito intermedio del número', () => {
    const out = redactPhone('+18095551234');
    expect(out).not.toContain('809');
    expect(out).not.toContain('555');
  });

  it('no revela nada si el número es demasiado corto', () => {
    expect(redactPhone('123')).toBe('***');
    expect(redactPhone('')).toBe('***');
  });

  it('tolera valores nulos sin lanzar', () => {
    expect(redactPhone(null)).toBe('***');
    expect(redactPhone(undefined)).toBe('***');
  });
});

describe('redactText', () => {
  it('sustituye el contenido por su longitud, no por un fragmento', () => {
    // Un prefijo de 100 caracteres de una nota de voz ya revela el motivo de consulta.
    const out = redactText('Buenas, quería una cita porque llevo días con dolor en el pecho');
    expect(out).toMatch(/^\[texto redactado, \d+ caracteres\]$/);
  });

  it('no contiene ninguna palabra del original', () => {
    const original = 'dolor en el pecho desde el martes';
    const out = redactText(original);
    for (const word of original.split(' ')) {
      expect(out).not.toContain(word);
    }
  });

  it('distingue vacío de contenido presente', () => {
    expect(redactText('')).toBe('[vacío]');
    expect(redactText(null)).toBe('[vacío]');
  });
});

describe('redactForLog', () => {
  it('redacta las claves sensibles de un objeto', () => {
    const out = redactForLog({
      shopId: 'shop_1',
      phoneNumber: '+18095551234',
      transcript: 'me duele la cabeza',
      body: 'texto del mensaje',
      modelId: 'gpt-x',
    }) as Record<string, unknown>;

    // Los campos operativos se conservan: sin ellos el log no sirve para diagnosticar.
    expect(out.shopId).toBe('shop_1');
    expect(out.modelId).toBe('gpt-x');

    expect(out.phoneNumber).toBe('***1234');
    expect(String(out.transcript)).toContain('redactado');
    expect(String(out.body)).toContain('redactado');
  });

  it('no filtra el contenido original en ninguna parte del resultado', () => {
    const out = redactForLog({
      clientWhatsApp: '+18095559999',
      message: 'tengo fiebre',
    });
    const dump = JSON.stringify(out);
    expect(dump).not.toContain('18095559999');
    expect(dump).not.toContain('fiebre');
  });

  it('redacta credenciales y tokens', () => {
    const out = redactForLog({
      accessToken: 'EAAG123456',
      authToken: 'abc',
      apiKey: 'sk-secreto',
      refreshToken: 'rt-secreto',
    });
    const dump = JSON.stringify(out);
    expect(dump).not.toContain('EAAG123456');
    expect(dump).not.toContain('sk-secreto');
    expect(dump).not.toContain('rt-secreto');
  });

  it('funciona con objetos anidados', () => {
    const out = redactForLog({
      ctx: { phoneNumber: '+18095551111', shopId: 'shop_2' },
    });
    expect(JSON.stringify(out)).not.toContain('8095551111');
    expect(JSON.stringify(out)).toContain('shop_2');
  });

  it('tolera valores no objeto', () => {
    expect(redactForLog(null)).toBeNull();
    expect(redactForLog('texto')).toBe('texto');
    expect(redactForLog(42)).toBe(42);
  });
});
