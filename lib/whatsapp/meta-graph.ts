/**
 * Meta Graph API client for WhatsApp Cloud API.
 * Single entry point for all Meta API calls — typed, with consistent error handling.
 */

/**
 * Versión de la Graph API (T16).
 *
 * Se exporta y se usa desde un único sitio a propósito. Antes había `v21.0` cableada en
 * `voice-transcriber.ts` mientras el resto usaba `v22.0`: cuando Meta retire una versión
 * —lo hace con ~2 años de aviso—, un literal disperso deja de funcionar sin que nadie
 * relacione el fallo con una fecha de caducidad anunciada hace meses.
 *
 * Al subir de versión, revisar los cambios de ruptura de las intermedias: Meta no garantiza
 * compatibilidad entre versiones mayores.
 */
export const GRAPH_VERSION = 'v22.0';
export const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

/**
 * Qué falló, en las categorías que exige T43.
 *
 * El plan pide distinguir «token revocado, número restringido, plantilla rechazada y
 * transporte caído». No es una taxonomía cosmética: cada una tiene una acción distinta y
 * confundirlas hace perder horas.
 *
 * Un token revocado exige reconectar la cuenta. Un número restringido exige hablar con
 * Meta. Un transporte caído **no exige nada**: se reintenta y se resuelve solo.
 *
 * El caso que motivó esto: `health-check` trataba cualquier excepción al consultar el
 * estado como `TOKEN_INVALID`, así que un corte de red de treinta segundos le decía a la
 * clínica que su token era inválido y que contactara a soporte. La clínica llamaba, y para
 * cuando alguien miraba ya funcionaba.
 */
export type MetaFailureKind =
  | 'transport'    // no hubo respuesta: DNS, timeout, conexión cortada
  | 'auth'         // token inválido, caducado o revocado
  | 'permission'   // el token es válido pero no puede hacer esto
  | 'rate_limit'   // demasiadas peticiones
  | 'server'       // 5xx de Meta: es suyo, no nuestro
  | 'request';     // 4xx: la petición está mal, reintentarla no arregla nada

export class MetaGraphError extends Error {
  constructor(
    message: string,
    public code: string,
    public httpStatus: number,
    public metaError?: any,
    /**
     * Categoría del fallo. `'request'` por defecto por compatibilidad con las llamadas
     * que ya existían; las de este módulo la informan siempre.
     */
    public kind: MetaFailureKind = 'request',
  ) {
    super(message);
    this.name = 'MetaGraphError';
  }

  /**
   * ¿Tiene sentido reintentar?
   *
   * Solo lo transitorio. Reintentar un token revocado o una petición malformada gasta
   * cuota y retrasa el aviso que la clínica necesita ver.
   */
  get retriable(): boolean {
    return this.kind === 'transport' || this.kind === 'rate_limit' || this.kind === 'server';
  }
}

/**
 * Subcódigos de Meta que significan que el token dejó de servir.
 *
 * Meta devuelve 400 en algunos de estos, no 401, así que el código HTTP por sí solo no
 * basta para saber que hay que reconectar.
 */
const AUTH_SUBCODES = new Set([458, 460, 463, 467, 492]);

/** Clasifica una respuesta de error de Meta. */
function classifyMetaError(httpStatus: number, error: any): MetaFailureKind {
  const code = error?.code;
  const subcode = error?.error_subcode;

  if (AUTH_SUBCODES.has(subcode) || code === 190) return 'auth';
  if (httpStatus === 401) return 'auth';
  if (httpStatus === 429 || code === 4 || code === 80007) return 'rate_limit';
  if (httpStatus >= 500) return 'server';
  if (httpStatus === 403 || code === 10 || (code >= 200 && code < 300)) return 'permission';
  return 'request';
}

export interface PhoneNumberInfo {
  id: string;
  display_phone_number: string;
  verified_name: string;
  status: 'PENDING' | 'CONNECTED' | 'OFFLINE' | 'UNVERIFIED' | string;
  platform_type: 'CLOUD_API' | 'NOT_APPLICABLE' | 'ON_PREMISE' | string;
  quality_rating?: string;
  code_verification_status?: string;
  name_status?: string;
  health_status?: any;
}

export interface WabaInfo {
  id: string;
  name: string;
  account_review_status?: string;
  business_verification_status?: string;
  primary_funding_id?: string;
  health_status?: {
    can_send_message?: 'AVAILABLE' | 'LIMITED' | 'BLOCKED';
    entities?: Array<{
      entity_type: string;
      id: string;
      can_send_message: string;
      errors?: Array<{ error_code: number; error_description: string; possible_solution?: string }>;
    }>;
  };
}

export interface SubscribedApp {
  whatsapp_business_api_data: {
    id: string;
    name: string;
    link?: string;
  };
  subscribed_fields?: string[];
}

async function metaFetch<T>(
  path: string,
  init: RequestInit & { token: string },
  errorContext: string,
): Promise<T> {
  const { token, headers, ...rest } = init;

  let res: Response;
  try {
    res = await fetch(`${GRAPH_BASE}${path}`, {
      ...rest,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      // Sin límite, una consulta de salud puede quedarse colgada y bloquear el panel
      // entero. Treinta segundos es holgado para la Graph API.
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    // No hubo respuesta. **No se sabe nada del token ni del número**, solo que no se pudo
    // preguntar. Tratarlo como token inválido sería inventar un diagnóstico.
    throw new MetaGraphError(
      `No se pudo contactar con Meta (${errorContext}).`,
      'TRANSPORT_FAILED',
      0,
      { cause: e instanceof Error ? e.message : String(e) },
      'transport',
    );
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const subcode = data?.error?.error_subcode;
    if (subcode === 2388001) {
      throw new MetaGraphError(
        'Tu número aún está activo en la app de WhatsApp del teléfono. Elimina la cuenta de la app (Ajustes → Cuenta → Eliminar mi cuenta), espera 5 minutos y vuelve a intentar.',
        'PHONE_IN_USE',
        res.status,
        data?.error,
        'request',
      );
    }
    throw new MetaGraphError(
      data?.error?.error_user_msg || data?.error?.message || `Meta API failed: ${errorContext}`,
      'META_API_ERROR',
      res.status,
      data?.error,
      classifyMetaError(res.status, data?.error),
    );
  }
  return data as T;
}

/** GET /{phone-id}?fields=... */
export async function getPhoneNumberStatus(phoneNumberId: string, token: string): Promise<PhoneNumberInfo> {
  return metaFetch<PhoneNumberInfo>(
    `/${phoneNumberId}?fields=id,display_phone_number,verified_name,status,platform_type,quality_rating,code_verification_status,name_status,health_status`,
    { token, method: 'GET' },
    'getPhoneNumberStatus',
  );
}

/**
 * GET /{waba-id}/phone_numbers — ids de los números de una cuenta.
 *
 * Con el token del usuario sirve para comprobar pertenencia: Meta solo responde si ese
 * usuario tiene acceso a la cuenta (revisión de seguridad 2026-12-22, A3).
 */
export async function listWabaPhoneNumberIds(wabaId: string, token: string): Promise<string[]> {
  const res = await metaFetch<{ data?: { id: string }[] }>(
    `/${encodeURIComponent(wabaId)}/phone_numbers?fields=id&limit=100`,
    { token, method: 'GET' },
    'listWabaPhoneNumberIds',
  );
  return (res.data ?? []).map((p) => p.id);
}

/** GET /{waba-id}?fields=... */
export async function getWabaInfo(wabaId: string, token: string): Promise<WabaInfo> {
  return metaFetch<WabaInfo>(
    // Sin `primary_funding_id`: exige que la app sea de un BSP y su error tumbaba la
    // consulta entera. El pago se lee de `health_status` (ver health-check.ts).
    `/${wabaId}?fields=id,name,account_review_status,business_verification_status,health_status`,
    { token, method: 'GET' },
    'getWabaInfo',
  );
}

/**
 * Campos del número para la página «Estado de WhatsApp».
 *
 * `whatsapp_business_manager_messaging_limit` es el límite diario de conversaciones que
 * inicia la empresa; `messaging_limit_tier`, el nombre antiguo, ya no lo devuelve Meta.
 * Todos se comprobaron contra la API el 2026-12-12 con una app que no es BSP.
 */
const PHONE_DETAIL_FIELDS = [
  'id', 'display_phone_number', 'verified_name', 'name_status', 'quality_rating', 'status',
  'platform_type', 'throughput', 'account_mode', 'code_verification_status',
  'whatsapp_business_manager_messaging_limit', 'is_official_business_account',
  'search_visibility', 'health_status',
].join(',');

/**
 * Campos de la cuenta. Sin `primary_funding_id` ni `currency`: el primero exige un BSP y
 * tumba la consulta entera; el segundo viene vacío. El pago se deduce de `health_status`.
 */
const WABA_DETAIL_FIELDS = [
  'id', 'name', 'business_verification_status', 'account_review_status', 'status',
  'owner_business_info', 'health_status',
].join(',');

export async function getPhoneNumberDetails(
  phoneNumberId: string, token: string,
): Promise<Record<string, unknown>> {
  return metaFetch<Record<string, unknown>>(
    `/${phoneNumberId}?fields=${PHONE_DETAIL_FIELDS}`,
    { token, method: 'GET' },
    'getPhoneNumberDetails',
  );
}

export async function getWabaDetails(
  wabaId: string, token: string,
): Promise<Record<string, unknown>> {
  return metaFetch<Record<string, unknown>>(
    `/${wabaId}?fields=${WABA_DETAIL_FIELDS}`,
    { token, method: 'GET' },
    'getWabaDetails',
  );
}

/** GET /{waba-id}/subscribed_apps */
export async function getSubscribedApps(wabaId: string, token: string): Promise<SubscribedApp[]> {
  const res = await metaFetch<{ data: SubscribedApp[] }>(
    `/${wabaId}/subscribed_apps`,
    { token, method: 'GET' },
    'getSubscribedApps',
  );
  return res.data || [];
}

/** POST /{waba-id}/subscribed_apps with subscribed_fields */
export async function subscribeApp(wabaId: string, token: string, subscribedFields: string[]): Promise<void> {
  await metaFetch(
    `/${wabaId}/subscribed_apps`,
    {
      token,
      method: 'POST',
      body: JSON.stringify({ subscribed_fields: subscribedFields }),
    },
    'subscribeApp',
  );
}

/** POST /{phone-id}/register */
export async function registerPhone(phoneNumberId: string, token: string, pin = '123456'): Promise<void> {
  await metaFetch(
    `/${phoneNumberId}/register`,
    {
      token,
      method: 'POST',
      body: JSON.stringify({ messaging_product: 'whatsapp', pin }),
    },
    'registerPhone',
  );
}

/** GET /oauth/access_token — exchange short-lived code for user token */
export async function exchangeCodeForToken(code: string, appId: string, appSecret: string): Promise<string> {
  const url = `${GRAPH_BASE}/oauth/access_token?client_id=${appId}&client_secret=${encodeURIComponent(appSecret)}&code=${encodeURIComponent(code)}`;
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    throw new MetaGraphError(
      data?.error?.message || 'Token exchange failed',
      'TOKEN_EXCHANGE_FAILED',
      res.status,
      data?.error,
    );
  }
  return data.access_token as string;
}

/** GET /me?fields=id — verify token validity */
export async function verifyToken(token: string): Promise<{ id: string }> {
  return metaFetch<{ id: string }>(
    `/me?fields=id`,
    { token, method: 'GET' },
    'verifyToken',
  );
}
