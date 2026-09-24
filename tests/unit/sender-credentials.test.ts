/**
 * T16 — Cada clínica envía con SUS credenciales (DEF-014).
 *
 * El plan es explícito: «Nunca usar token global de otra clínica como fallback».
 *
 * `lib/whatsapp/sender.ts` hacía justo eso: inicializaba las credenciales con las
 * variables de entorno globales y solo las sobrescribía **si** la clínica tenía las suyas.
 * Una clínica sin credenciales configuradas enviaba con el token global — es decir, desde
 * el número de WhatsApp de otra cuenta.
 *
 * Por qué importa: el paciente recibe el mensaje desde un remitente que no es su clínica,
 * las respuestas llegan al webhook equivocado, y el consumo se factura a la cuenta ajena.
 * Meta además atribuye la calidad del envío a ese número, así que una clínica puede
 * degradar la reputación del número de otra.
 *
 * Estas pruebas cubren la decisión de credenciales de forma pura, sin red ni base de
 * datos: el defecto está en qué credencial se elige, no en el transporte.
 */

import { describe, it, expect } from 'vitest';
import { resolveSendCredentials } from '@/lib/whatsapp/credentials';

const GLOBAL = {
  metaAccessToken: 'GLOBAL_TOKEN_NO_DEBE_USARSE',
  metaPhoneNumberId: 'GLOBAL_PHONE_ID',
  twilioAccountSid: 'AC_GLOBAL',
  twilioAuthToken: 'GLOBAL_TWILIO_TOKEN',
  twilioPhoneNumber: '+10000000000',
};

describe('META — credenciales por clínica', () => {
  it('usa las credenciales de la clínica cuando están configuradas', () => {
    const r = resolveSendCredentials({
      provider: 'META',
      shop: { metaAccessToken: 'TOKEN_CLINICA_A', metaPhoneNumberId: 'PHONE_A' },
      global: GLOBAL,
    });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.credentials.metaAccessToken).toBe('TOKEN_CLINICA_A');
    expect(r.credentials.metaPhoneNumberId).toBe('PHONE_A');
  });

  it('NO cae al token global cuando la clínica no tiene credenciales', () => {
    // Este es el defecto: antes enviaba con el token global, o sea desde el número de
    // otra cuenta.
    const r = resolveSendCredentials({
      provider: 'META',
      shop: { metaAccessToken: null, metaPhoneNumberId: null },
      global: GLOBAL,
    });

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('SHOP_CREDENTIALS_MISSING');
  });

  it('el resultado no contiene el token global bajo ninguna forma', () => {
    const r = resolveSendCredentials({
      provider: 'META',
      shop: { metaAccessToken: null, metaPhoneNumberId: null },
      global: GLOBAL,
    });
    expect(JSON.stringify(r)).not.toContain('GLOBAL_TOKEN_NO_DEBE_USARSE');
  });

  it('exige token Y phoneNumberId: un token suelto no basta', () => {
    // Con token pero sin número, antes se mezclaba el token de la clínica con el
    // phone_number_id global: el mensaje saldría desde el número equivocado.
    const r = resolveSendCredentials({
      provider: 'META',
      shop: { metaAccessToken: 'TOKEN_CLINICA_A', metaPhoneNumberId: null },
      global: GLOBAL,
    });

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('SHOP_CREDENTIALS_MISSING');
  });

  it('no mezcla el número de una clínica con el token de otra', () => {
    const r = resolveSendCredentials({
      provider: 'META',
      shop: { metaAccessToken: null, metaPhoneNumberId: 'PHONE_A' },
      global: GLOBAL,
    });
    expect(r.ok).toBe(false);
  });
});

describe('TWILIO — credenciales por clínica', () => {
  it('usa las credenciales de la clínica cuando están configuradas', () => {
    const r = resolveSendCredentials({
      provider: 'TWILIO',
      shop: { twilioAccountSid: 'AC_CLINICA_A', twilioAuthToken: 'TOKEN_A' },
      global: GLOBAL,
    });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.credentials.twilioAccountSid).toBe('AC_CLINICA_A');
    expect(r.credentials.twilioAuthToken).toBe('TOKEN_A');
  });

  it('NO cae a las credenciales globales', () => {
    const r = resolveSendCredentials({
      provider: 'TWILIO',
      shop: { twilioAccountSid: null, twilioAuthToken: null },
      global: GLOBAL,
    });

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('SHOP_CREDENTIALS_MISSING');
    expect(JSON.stringify(r)).not.toContain('GLOBAL_TWILIO_TOKEN');
  });

  it('exige sid Y token: uno solo no basta', () => {
    const r = resolveSendCredentials({
      provider: 'TWILIO',
      shop: { twilioAccountSid: 'AC_CLINICA_A', twilioAuthToken: null },
      global: GLOBAL,
    });
    expect(r.ok).toBe(false);
  });
});

describe('modo de desarrollo', () => {
  it('permite las credenciales globales SOLO con la señal explícita', () => {
    // Para poder probar en local sin credenciales por clínica. Es una decisión
    // consciente y nombrada, no un comportamiento por defecto.
    const r = resolveSendCredentials({
      provider: 'META',
      shop: { metaAccessToken: null, metaPhoneNumberId: null },
      global: GLOBAL,
      allowGlobalFallback: true,
    });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.credentials.metaAccessToken).toBe('GLOBAL_TOKEN_NO_DEBE_USARSE');
    // Y queda marcado, para que quien lo reciba sepa que no es una credencial de clínica.
    expect(r.usedGlobalFallback).toBe(true);
  });

  it('sin la señal, el fallback no se activa aunque existan credenciales globales', () => {
    const r = resolveSendCredentials({
      provider: 'META',
      shop: { metaAccessToken: null, metaPhoneNumberId: null },
      global: GLOBAL,
    });
    expect(r.ok).toBe(false);
  });
});
