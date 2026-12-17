/**
 * T06 — Higiene de registros: el código no debe volcar datos de paciente (DEF-006).
 *
 * `tests/unit/redaction.test.ts` comprueba que los ayudantes de redacción funcionan. Eso
 * no basta: un ayudante correcto que nadie llama no protege nada — es la misma lección de
 * T04-a, donde `resolveTenant` era correcto pero ninguna ruta lo usaba.
 *
 * Esta prueba audita el **código fuente** de los módulos que manejan contenido de paciente
 * y falla si reaparece el patrón corregido: pasar la transcripción o el teléfono crudos a
 * un `console.*`.
 *
 * Es una prueba de forma, no de comportamiento, y se asume la limitación: detecta el
 * patrón concreto que se corrigió, no toda forma imaginable de filtrar datos. Sirve para
 * que una edición distraída no reintroduzca exactamente este defecto.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

describe('voice-transcriber no registra el contenido de la nota de voz', () => {
  const source = read('lib/whatsapp/voice-transcriber.ts');

  it('no pasa la transcripción cruda a console.*', () => {
    // El defecto original: transcript.substring(0, 100) dentro de un console.log.
    expect(source).not.toMatch(/console\.\w+\([^)]*transcript\.substring/);
  });

  it('no interpola la transcripción en una plantilla de log', () => {
    expect(source).not.toMatch(/console\.\w+\([^)]*\$\{transcript\}/);
  });

  it('usa el ayudante de redacción', () => {
    expect(source).toContain('redactText');
  });
});

describe('agente de WhatsApp no registra el teléfono del paciente', () => {
  const source = read('lib/whatsapp/agent/run.ts');

  it('no incluye `phoneNumber` sin redactar en un console.*', () => {
    // Se busca la forma abreviada de objeto `{ ..., phoneNumber, ... }` dentro de un log.
    // Solo el interior de una llamada console.*( ... ): `[^()]` evita cruzar el
    // paréntesis de cierre y capturar código posterior, que producía falsos positivos.
    const logsWithRawPhone = source.match(
      /console\.\w+\([^()]*\bphoneNumber\b(?!\s*:)[^()]*\)/g,
    );
    expect(
      logsWithRawPhone,
      `logs con phoneNumber sin redactar:\n${(logsWithRawPhone ?? []).join('\n---\n')}`,
    ).toBeNull();
  });

  it('usa el ayudante de redacción para el teléfono', () => {
    expect(source).toContain('redactPhone');
  });
});

describe('ningún módulo registra credenciales de tenant', () => {
  // Estas columnas guardan tokens de proveedor por clínica. Nunca deben imprimirse.
  const secretFields = ['twilioAuthToken', 'metaAccessToken', 'googleCalendarRefreshToken'];
  const files = [
    'lib/whatsapp/voice-transcriber.ts',
    'lib/whatsapp/agent/run.ts',
    'lib/auth-middleware.ts',
    'lib/tenancy/context.ts',
    'lib/booking/service.ts',
  ];

  for (const file of files) {
    it(`${file} no imprime credenciales de proveedor`, () => {
      const source = read(file);
      for (const field of secretFields) {
        expect(
          source.match(new RegExp(`console\\.\\w+\\([^;]*${field}`, 's')),
          `${file} imprime ${field}`,
        ).toBeNull();
      }
    });
  }
});

describe('el middleware de autenticación no registra identidad', () => {
  const source = read('lib/auth-middleware.ts');

  it('no imprime el correo de la persona autenticada', () => {
    // El log anterior incluía `email` en cada petición autenticada.
    expect(source).not.toMatch(/console\.\w+\([^()]*\bemail\b/);
  });
});

describe('E2E-M7 — sin correos ni teléfonos interpolados en logs', () => {
  const files = ['lib/email.ts', 'lib/whatsapp/sender.ts', 'lib/auth-utils.ts'];
  for (const f of files) {
    it(`${f} no interpola destinatarios en console.*`, () => {
      expect(read(f)).not.toMatch(/console\.\w+\(.*\$\{(to|email|phone|phoneNumber|user\.email)\}/);
    });
  }
  it('auth-utils no registra user.email', () => {
    expect(read('lib/auth-utils.ts')).not.toMatch(/console\.\w+\([^;]*email:\s*\w+\.email/);
  });
});
