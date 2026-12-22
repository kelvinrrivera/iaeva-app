/**
 * Revisión de seguridad 2026-12-22, A2.
 *
 * `POST /api/whatsapp/verify/check` no exigía sesión y escribía `whatsappPhoneNumber` en la
 * clínica cuyo `shopId` venía en el cuerpo: cualquiera que verificase un teléfono suyo podía
 * cambiar el número de WhatsApp de otra clínica. `verify/send` enviaba códigos de Twilio sin
 * CAPTCHA (gasto de SMS). Ninguna pantalla los usaba: se eliminan.
 */
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');

describe('endpoints públicos de verificación de WhatsApp', () => {
  it.each(['app/api/whatsapp/verify/check/route.ts', 'app/api/whatsapp/verify/send/route.ts'])(
    '%s ya no existe',
    (file) => {
      expect(existsSync(resolve(root, file))).toBe(false);
    },
  );
});
