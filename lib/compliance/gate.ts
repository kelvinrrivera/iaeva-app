/**
 * Motor de políticas de mercado (T07).
 *
 * Decide si una combinación concreta de (mercado, función, idioma, proveedor) puede
 * operar. Es la puerta que impide vender o activar funciones en un país cuyo expediente no
 * está completo.
 *
 * Reglas que impone, tomadas del plan maestro y de 03-CUMPLIMIENTO:
 *
 *  1. **Falla cerrado.** Un mercado desconocido, una aprobación caducada o una combinación
 *     fuera del alcance revisado bloquean. Nunca se deduce permiso: ni del idioma, ni de
 *     que exista una ley implementada para otro país, ni de que un mercado vecino esté
 *     aprobado.
 *  2. **El alcance es exacto.** La aprobación cubre funciones, idiomas y proveedores
 *     concretos. Cambiar de proveedor cambia las transferencias de datos, así que exige
 *     nueva revisión; hablar otro idioma no amplía lo aprobado.
 *  3. **Caduca.** Una aprobación sin fecha de revisión es una aprobación que nadie volverá
 *     a mirar, así que se trata como no vigente.
 *  4. **Bloquear la venta NO bloquea los derechos.** El plan lo exige expresamente: la
 *     falta de aprobación «no bloquea exportación, derechos ni atención de incidente». Un
 *     país cerrado no puede dejar a sus pacientes sin poder ejercer acceso o supresión, ni
 *     sin soporte ante un incidente.
 *
 * Este módulo **no interpreta leyes**. Lee un registro que mantienen personas con
 * competencia para ello; el plan prohíbe «meter interpretación libre de leyes en un LLM de
 * producción».
 */

/** Versión de la lógica de evaluación. Cambia si cambian las reglas. */
export const POLICY_VERSION = 'market-gate/1';

export type MarketStatus =
  | 'research_required'
  | 'legal_review'
  | 'technical_validation'
  | 'pilot_approved'
  | 'production_approved'
  | 'suspended';

/** Funciones comerciales, sujetas a aprobación. */
export type CommercialFeature = 'booking' | 'whatsapp' | 'marketing' | 'asr' | 'tts';

/**
 * Funciones que **nunca** se bloquean por falta de aprobación de mercado.
 *
 * Cerrar un país a la venta no puede impedir que sus pacientes ejerzan derechos, que la
 * clínica exporte sus datos al marcharse, ni que se atienda un incidente.
 */
export type ProtectedFeature =
  | 'privacy_request'
  | 'data_export'
  | 'incident_response'
  | 'support';

export type Feature = CommercialFeature | ProtectedFeature;

const PROTECTED_FEATURES: ReadonlySet<string> = new Set<ProtectedFeature>([
  'privacy_request',
  'data_export',
  'incident_response',
  'support',
]);

export interface ReleaseScope {
  market: string;
  feature: Feature;
  locale: string;
  provider: string;
}

export interface MarketRegistryEntry {
  marketId: string;
  status: MarketStatus;
  approvedLocales: string[];
  features: Record<CommercialFeature, boolean>;
  approvedProviders: string[];
  /** Fecha límite de la revisión vigente. `null` = no vigente. */
  reviewDueAt: Date | null;
  /** Referencia al expediente que respalda la aprobación. `null` = sin respaldo. */
  legalApprovalRef: string | null;
}

export type GateReasonCode =
  | 'MARKET_UNKNOWN'
  | 'MARKET_NOT_APPROVED'
  | 'MARKET_SUSPENDED'
  | 'FEATURE_NOT_APPROVED'
  | 'LOCALE_NOT_APPROVED'
  | 'PROVIDER_NOT_APPROVED'
  | 'REVIEW_EXPIRED'
  | 'LEGAL_APPROVAL_MISSING';

export interface GateDecision {
  allowed: boolean;
  /** Todos los motivos, no solo el primero: quien opera necesita saber qué falta. */
  reasonCodes: GateReasonCode[];
  policyVersion: string;
}

export type MarketRegistry = ReadonlyMap<string, MarketRegistryEntry>;

/**
 * Evalúa si una combinación puede operar en un mercado.
 *
 * La decisión no incluye referencias al expediente ni datos internos: puede acabar en una
 * respuesta de API.
 */
export function evaluateMarket(
  scope: ReleaseScope,
  now: Date,
  registry: MarketRegistry,
): GateDecision {
  // Los derechos y la atención de incidentes se resuelven antes que nada: no dependen de
  // que el mercado esté aprobado, ni siquiera de que exista en el registro.
  if (PROTECTED_FEATURES.has(scope.feature)) {
    return { allowed: true, reasonCodes: [], policyVersion: POLICY_VERSION };
  }

  const entry = registry.get(scope.market);
  if (!entry) {
    return {
      allowed: false,
      reasonCodes: ['MARKET_UNKNOWN'],
      policyVersion: POLICY_VERSION,
    };
  }

  const reasons: GateReasonCode[] = [];

  if (entry.status === 'suspended') {
    reasons.push('MARKET_SUSPENDED');
  } else if (entry.status !== 'production_approved' && entry.status !== 'pilot_approved') {
    reasons.push('MARKET_NOT_APPROVED');
  }

  // Una aprobación sin expediente que la respalde es solo una fila editada.
  if (!entry.legalApprovalRef) reasons.push('LEGAL_APPROVAL_MISSING');

  // Sin fecha de revisión, o con la fecha pasada, la aprobación no está vigente.
  if (!entry.reviewDueAt || entry.reviewDueAt.getTime() <= now.getTime()) {
    reasons.push('REVIEW_EXPIRED');
  }

  if (!entry.features[scope.feature as CommercialFeature]) {
    reasons.push('FEATURE_NOT_APPROVED');
  }

  if (!entry.approvedLocales.includes(scope.locale)) {
    reasons.push('LOCALE_NOT_APPROVED');
  }

  if (!entry.approvedProviders.includes(scope.provider)) {
    reasons.push('PROVIDER_NOT_APPROVED');
  }

  return {
    allowed: reasons.length === 0,
    reasonCodes: reasons,
    policyVersion: POLICY_VERSION,
  };
}
