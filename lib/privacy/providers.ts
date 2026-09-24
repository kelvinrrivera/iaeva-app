/**
 * Selección de subencargados autorizados (T20).
 *
 * `selectProvider(scope, feature)` devuelve **solo un proveedor autorizado para ese
 * mercado**, o el motivo del rechazo. El plan lo exige: «rechazar fallback fuera de región
 * o proveedor aprobado».
 *
 * ## Por qué esto no es una comprobación de configuración más
 *
 * El caso que evita es concreto: el proveedor principal falla y el código —con buena
 * intención— reintenta contra otro. Si ese otro no está aprobado para el mercado, una
 * caída de servicio se convierte en una transferencia de datos de salud a un tercero no
 * autorizado, hecha automáticamente y sin que nadie la decida. El fallback silencioso es
 * cómodo cuando lo que se mueve son bytes de una caché; aquí lo que se mueve es el motivo
 * de consulta de una persona.
 *
 * Por eso la función **no tiene un camino de fallback**. Devuelve un proveedor o un
 * rechazo, y quien llama decide qué hacer con el rechazo —normalmente, no enviar.
 *
 * ## Falla cerrado
 *
 * Un mercado desconocido, una función no declarada o un proveedor que no está en
 * `approvedProviders` producen rechazo. Hoy **ningún mercado tiene proveedores aprobados**,
 * así que esta función rechaza siempre: es el estado correcto mientras D-06 siga abierto, y
 * la prueba de que el control existe de verdad y no solo en el documento.
 */

import providersConfig from '@/config/providers.json';
import { loadMarketRegistry } from '@/lib/compliance/registry';

export type ProviderCapability =
  | 'messaging'
  | 'asr'
  | 'tts'
  | 'llm'
  | 'database'
  | 'auth'
  | 'storage'
  | 'calendar'
  | 'payments';

export interface ProviderRecord {
  id: string;
  name: string;
  capabilities: string[];
  receivesPatientData: boolean;
  dataCategories: string[];
  /** Región verificada documentalmente. `unknown` mientras D-06 siga abierto. */
  region: string;
  dpaSigned: boolean;
  trainingOptOut: string;
  notes: string;
}

interface ProvidersConfig {
  schemaVersion: number;
  warning: string;
  providers: ProviderRecord[];
}

const CONFIG = providersConfig as ProvidersConfig;

export type ProviderRejectionReason =
  | 'UNKNOWN_MARKET'
  | 'NO_APPROVED_PROVIDERS'
  | 'CAPABILITY_NOT_AVAILABLE'
  | 'PROVIDER_NOT_APPROVED_FOR_MARKET'
  | 'PROVIDER_NOT_REGISTERED';

export type ProviderSelection =
  | { ok: true; provider: ProviderRecord }
  | { ok: false; reason: ProviderRejectionReason; detail: string };

/** Todos los proveedores inventariados. Inventario ≠ autorización. */
export function listProviders(): ProviderRecord[] {
  return CONFIG.providers;
}

export function getProvider(id: string): ProviderRecord | null {
  return CONFIG.providers.find((p) => p.id === id) ?? null;
}

/**
 * Elige el proveedor autorizado para una capacidad en un mercado.
 *
 * `preferredId` permite pedir uno concreto: se devuelve **solo si además está aprobado**.
 * Sin preferencia, se toma el primero de `approvedProviders` que tenga la capacidad, en el
 * orden declarado en el registro — ese orden es una decisión del mercado, no una
 * casualidad.
 */
export function selectProvider(
  scope: { market: string },
  capability: ProviderCapability,
  opts: { preferredId?: string } = {},
): ProviderSelection {
  // El registro es un Map indexado por marketId.
  const market = loadMarketRegistry().get(scope.market);

  if (!market) {
    // Un mercado que no está en el registro no tiene proveedores aprobados por
    // definición. Tratarlo como «sin restricción» sería justo al revés.
    return {
      ok: false,
      reason: 'UNKNOWN_MARKET',
      detail: `El mercado "${scope.market}" no está en el registro.`,
    };
  }

  const approved = market.approvedProviders ?? [];

  if (approved.length === 0) {
    return {
      ok: false,
      reason: 'NO_APPROVED_PROVIDERS',
      detail:
        `El mercado "${scope.market}" no tiene ningún proveedor aprobado. ` +
        'Requiere expediente y aprobación antes de enviar datos.',
    };
  }

  if (opts.preferredId) {
    const preferred = getProvider(opts.preferredId);

    if (!preferred) {
      return {
        ok: false,
        reason: 'PROVIDER_NOT_REGISTERED',
        detail: `"${opts.preferredId}" no está en el inventario de subencargados.`,
      };
    }

    if (!approved.includes(opts.preferredId)) {
      // El caso que da sentido a todo el módulo: pedir explícitamente un proveedor no
      // aprobado para ese mercado.
      return {
        ok: false,
        reason: 'PROVIDER_NOT_APPROVED_FOR_MARKET',
        detail:
          `"${preferred.name}" no está aprobado para "${scope.market}".`,
      };
    }

    if (!preferred.capabilities.includes(capability)) {
      return {
        ok: false,
        reason: 'CAPABILITY_NOT_AVAILABLE',
        detail: `"${preferred.name}" no ofrece "${capability}".`,
      };
    }

    return { ok: true, provider: preferred };
  }

  // Sin preferencia: el primero aprobado que tenga la capacidad.
  for (const id of approved) {
    const provider = getProvider(id);
    if (provider?.capabilities.includes(capability)) {
      return { ok: true, provider };
    }
  }

  return {
    ok: false,
    reason: 'CAPABILITY_NOT_AVAILABLE',
    detail:
      `Ningún proveedor aprobado para "${scope.market}" ofrece "${capability}".`,
  };
}

/**
 * Proveedores que reciben datos de pacientes y siguen sin DPA verificado.
 *
 * Para que «falta documentación» sea una lista concreta y no una sensación. Se usa en el
 * informe de estado; no bloquea por sí sola, porque el bloqueo efectivo lo aplica
 * `selectProvider` a través de `approvedProviders`.
 */
export function providersPendingVerification(): ProviderRecord[] {
  return CONFIG.providers.filter((p) => p.receivesPatientData && !p.dpaSigned);
}

/**
 * ¿Hay algún proveedor autorizado a recibir datos de pacientes en algún mercado?
 *
 * Devuelve `false` hoy, y debe seguir devolviéndolo hasta que un mercado se apruebe. Es la
 * comprobación que impide dar por buena una activación comercial por descuido.
 */
export function anyMarketHasApprovedProviders(): boolean {
  for (const market of loadMarketRegistry().values()) {
    if ((market.approvedProviders ?? []).length > 0) return true;
  }
  return false;
}
