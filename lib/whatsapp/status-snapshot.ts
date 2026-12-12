/**
 * Foto del estado de WhatsApp de una clínica, para la página «Estado de WhatsApp».
 *
 * Traduce lo que Meta dice del número y de la cuenta a términos que entiende una clínica:
 * «calidad alta», «2.000 conversaciones al día», «problema con el método de pago».
 *
 * Se toma al pulsar «Comprobar ahora» y se guarda en `Shop.whatsappStatusSnapshot`; la
 * página la lee sin volver a preguntar a Meta.
 *
 * Una parte que no se pudo leer queda en `null` y se nombra en `errors`. Mostrarla como
 * «correcta» sería exactamente el tipo de afirmación falsa que esta página existe para
 * evitar.
 */

import {
  getPhoneNumberDetails,
  getWabaDetails,
  getSubscribedApps,
} from './meta-graph';

export type Quality = 'high' | 'medium' | 'low' | 'unknown';
export type SendState = 'available' | 'limited' | 'blocked' | 'unknown';

export interface AccountProblem {
  code: number | null;
  description: string;
  solution: string | null;
}

export interface WhatsAppStatusSnapshot {
  checkedAt: string;
  phone: {
    displayNumber: string | null;
    displayName: string | null;
    /** El nombre visible lo aprueba Meta; hasta entonces el paciente ve solo el número. */
    nameApproved: boolean;
    nameStatus: string | null;
    quality: Quality;
    connected: boolean;
    status: string | null;
    mode: 'cloud_api' | 'coexistence' | 'unknown';
    /** Conversaciones al día que puede iniciar la clínica. `null` si Meta no lo dice. */
    dailyConversationLimit: number | 'unlimited' | null;
    throughput: string | null;
    officialBusinessAccount: boolean;
    canSend: SendState;
    problems: AccountProblem[];
  } | null;
  account: {
    name: string | null;
    ownerBusiness: string | null;
    businessVerified: boolean;
    verificationStatus: string | null;
    reviewApproved: boolean;
    reviewStatus: string | null;
    active: boolean;
    paymentProblem: boolean;
    canSend: SendState;
    problems: AccountProblem[];
  } | null;
  webhook: {
    ourAppSubscribed: boolean | null;
    otherApps: string[];
  };
  /** Partes que no se pudieron leer: `phone`, `account`, `webhook`. */
  errors: string[];
}

const PAYMENT_ERROR_CODE = 141006;

const QUALITY: Record<string, Quality> = { GREEN: 'high', YELLOW: 'medium', RED: 'low' };

const LIMITS: Record<string, number | 'unlimited'> = {
  TIER_50: 50,
  TIER_250: 250,
  TIER_1K: 1000,
  TIER_2K: 2000,
  TIER_10K: 10000,
  TIER_100K: 100000,
  TIER_UNLIMITED: 'unlimited',
};

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function sendState(v: unknown): SendState {
  if (v === 'AVAILABLE') return 'available';
  if (v === 'LIMITED') return 'limited';
  if (v === 'BLOCKED') return 'blocked';
  return 'unknown';
}

function entities(health: unknown): any[] {
  const list = (health as { entities?: unknown } | undefined)?.entities;
  return Array.isArray(list) ? list : [];
}

function problemsOf(entity: any): AccountProblem[] {
  if (!Array.isArray(entity?.errors)) return [];
  return entity.errors.map((e: any) => ({
    code: typeof e?.error_code === 'number' ? e.error_code : null,
    description: str(e?.error_description) ?? 'Problema sin descripción',
    solution: str(e?.possible_solution),
  }));
}

export interface BuildSnapshotInput {
  phone: Record<string, any> | null;
  waba: Record<string, any> | null;
  apps: Array<{ whatsapp_business_api_data?: { id?: string; name?: string } }> | null;
  appId: string | null;
  now?: Date;
  coexistence?: boolean;
  errors?: string[];
}

/** Traducción pura de las respuestas de Meta. Sin red: es lo que se prueba. */
export function buildStatusSnapshot(input: BuildSnapshotInput): WhatsAppStatusSnapshot {
  const { phone, waba, apps, appId } = input;
  const now = input.now ?? new Date();

  let phoneOut: WhatsAppStatusSnapshot['phone'] = null;
  if (phone) {
    // El estado del propio número, no el agregado: el agregado hereda los bloqueos de la
    // cuenta (p. ej. el pago) aunque el número pueda responder.
    const own = entities(phone.health_status).find((e) => e?.entity_type === 'PHONE_NUMBER');
    const limitRaw = str(phone.whatsapp_business_manager_messaging_limit);
    const platform = str(phone.platform_type);

    phoneOut = {
      displayNumber: str(phone.display_phone_number),
      displayName: str(phone.verified_name),
      nameApproved: phone.name_status === 'APPROVED',
      nameStatus: str(phone.name_status),
      quality: QUALITY[phone.quality_rating as string] ?? 'unknown',
      connected: phone.status === 'CONNECTED',
      status: str(phone.status),
      mode: input.coexistence
        ? 'coexistence'
        : platform === 'CLOUD_API' ? 'cloud_api' : 'unknown',
      dailyConversationLimit: limitRaw ? (LIMITS[limitRaw] ?? null) : null,
      throughput: str(phone.throughput?.level),
      officialBusinessAccount: phone.is_official_business_account === true,
      canSend: sendState(own?.can_send_message ?? phone.health_status?.can_send_message),
      problems: problemsOf(own),
    };
  }

  let accountOut: WhatsAppStatusSnapshot['account'] = null;
  if (waba) {
    const own = entities(waba.health_status).find((e) => e?.entity_type === 'WABA');
    const problems = entities(waba.health_status).flatMap(problemsOf);

    accountOut = {
      name: str(waba.name),
      ownerBusiness: str(waba.owner_business_info?.name),
      businessVerified: waba.business_verification_status === 'verified',
      verificationStatus: str(waba.business_verification_status),
      reviewApproved: waba.account_review_status === 'APPROVED',
      reviewStatus: str(waba.account_review_status),
      active: waba.status === undefined ? true : waba.status === 'ACTIVE',
      paymentProblem: problems.some((p) => p.code === PAYMENT_ERROR_CODE),
      canSend: sendState(own?.can_send_message ?? waba.health_status?.can_send_message),
      problems,
    };
  }

  let webhook: WhatsAppStatusSnapshot['webhook'] = { ourAppSubscribed: null, otherApps: [] };
  if (apps) {
    webhook = {
      ourAppSubscribed: appId
        ? apps.some((a) => a.whatsapp_business_api_data?.id === appId)
        : null,
      otherApps: apps
        .filter((a) => a.whatsapp_business_api_data?.id !== appId)
        .map((a) => a.whatsapp_business_api_data?.name ?? 'App sin nombre'),
    };
  }

  return {
    checkedAt: now.toISOString(),
    phone: phoneOut,
    account: accountOut,
    webhook,
    errors: input.errors ?? [],
  };
}

/**
 * Pregunta a Meta y construye la foto.
 *
 * Las tres consultas son independientes: si una falla, las otras siguen y la que falló se
 * nombra en `errors`. Un fallo parcial no debe dejar a la clínica sin el resto de datos.
 */
export async function fetchStatusSnapshot(params: {
  phoneNumberId: string;
  wabaId: string;
  token: string;
  appId: string | null;
  coexistence?: boolean;
}): Promise<WhatsAppStatusSnapshot> {
  const [phone, waba, apps] = await Promise.allSettled([
    getPhoneNumberDetails(params.phoneNumberId, params.token),
    getWabaDetails(params.wabaId, params.token),
    getSubscribedApps(params.wabaId, params.token),
  ]);

  const errors: string[] = [];
  if (phone.status === 'rejected') errors.push('phone');
  if (waba.status === 'rejected') errors.push('account');
  if (apps.status === 'rejected') errors.push('webhook');

  return buildStatusSnapshot({
    phone: phone.status === 'fulfilled' ? phone.value : null,
    waba: waba.status === 'fulfilled' ? waba.value : null,
    apps: apps.status === 'fulfilled' ? (apps.value as any) : null,
    appId: params.appId,
    coexistence: params.coexistence,
    errors,
  });
}
