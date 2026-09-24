/**
 * Resolución de credenciales de envío por clínica (T16).
 *
 * El plan lo exige sin ambigüedad: «Nunca usar token global de otra clínica como
 * fallback».
 *
 * `lib/whatsapp/sender.ts` hacía exactamente eso: inicializaba las credenciales con las
 * variables de entorno globales y solo las sobrescribía **si** la clínica tenía las suyas.
 * Su propio comentario lo admitía: «can be from shop or global fallback». Una clínica sin
 * credenciales configuradas enviaba con el token global.
 *
 * Consecuencias de ese fallback:
 *
 *  - el paciente recibe el mensaje desde un número que **no es el de su clínica**;
 *  - sus respuestas llegan al webhook de la cuenta dueña de ese número;
 *  - el consumo se factura a esa cuenta ajena;
 *  - Meta atribuye la calidad del envío a ese número, así que una clínica puede degradar
 *    la reputación del número de otra.
 *
 * Regla que impone este módulo: **falla cerrado**. Sin credenciales propias completas, no
 * se envía. El fallback global existe solo para desarrollo local y exige una señal
 * explícita; además el resultado queda marcado con `usedGlobalFallback` para que quien lo
 * reciba sepa que no es una credencial de clínica.
 */

export type WhatsAppProvider = 'META' | 'TWILIO';

export interface ShopCredentials {
  metaAccessToken?: string | null;
  metaPhoneNumberId?: string | null;
  twilioAccountSid?: string | null;
  twilioAuthToken?: string | null;
}

export interface GlobalCredentials {
  metaAccessToken?: string | null;
  metaPhoneNumberId?: string | null;
  twilioAccountSid?: string | null;
  twilioAuthToken?: string | null;
  twilioPhoneNumber?: string | null;
}

export interface ResolveCredentialsInput {
  provider: WhatsAppProvider;
  shop: ShopCredentials;
  global: GlobalCredentials;
  /**
   * Permite usar las credenciales globales. Solo para desarrollo local.
   *
   * Es un parámetro explícito y no una variable leída aquí dentro: quien lo active tiene
   * que escribirlo en el código que llama, y eso se ve en una revisión.
   */
  allowGlobalFallback?: boolean;
}

export interface ResolvedCredentials {
  metaAccessToken?: string;
  metaPhoneNumberId?: string;
  twilioAccountSid?: string;
  twilioAuthToken?: string;
}

export type ResolveCredentialsResult =
  | { ok: true; credentials: ResolvedCredentials; usedGlobalFallback: boolean }
  | { ok: false; code: 'SHOP_CREDENTIALS_MISSING'; provider: WhatsAppProvider };

/**
 * Decide con qué credenciales envía una clínica.
 *
 * Exige el **par completo** en ambos proveedores. Un token sin número mezclaría la
 * credencial de una clínica con el identificador de otra, y el mensaje saldría desde el
 * número equivocado.
 *
 * El resultado de fallo **no incluye** ninguna credencial: puede acabar en un log.
 */
export function resolveSendCredentials(
  input: ResolveCredentialsInput,
): ResolveCredentialsResult {
  const { provider, shop, global, allowGlobalFallback = false } = input;

  if (provider === 'META') {
    const token = shop.metaAccessToken?.trim();
    const phoneId = shop.metaPhoneNumberId?.trim();

    if (token && phoneId) {
      return {
        ok: true,
        credentials: { metaAccessToken: token, metaPhoneNumberId: phoneId },
        usedGlobalFallback: false,
      };
    }

    if (allowGlobalFallback) {
      const gToken = global.metaAccessToken?.trim();
      const gPhoneId = global.metaPhoneNumberId?.trim();
      if (gToken && gPhoneId) {
        return {
          ok: true,
          credentials: { metaAccessToken: gToken, metaPhoneNumberId: gPhoneId },
          usedGlobalFallback: true,
        };
      }
    }

    return { ok: false, code: 'SHOP_CREDENTIALS_MISSING', provider };
  }

  // TWILIO
  const sid = shop.twilioAccountSid?.trim();
  const authToken = shop.twilioAuthToken?.trim();

  if (sid && authToken) {
    return {
      ok: true,
      credentials: { twilioAccountSid: sid, twilioAuthToken: authToken },
      usedGlobalFallback: false,
    };
  }

  if (allowGlobalFallback) {
    const gSid = global.twilioAccountSid?.trim();
    const gToken = global.twilioAuthToken?.trim();
    if (gSid && gToken) {
      return {
        ok: true,
        credentials: { twilioAccountSid: gSid, twilioAuthToken: gToken },
        usedGlobalFallback: true,
      };
    }
  }

  return { ok: false, code: 'SHOP_CREDENTIALS_MISSING', provider };
}
