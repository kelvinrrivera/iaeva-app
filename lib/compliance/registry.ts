/**
 * Carga del registro de mercados (T07).
 *
 * El registro vive en `config/markets/registry.json`, como datos versionados en Git, no en
 * base de datos: un cambio de estado de mercado debe pasar por revisión de código y quedar
 * en el historial, no aplicarse editando una fila.
 *
 * Cambiar `status` aquí **no habilita nada por sí solo**. `evaluateMarket` exige además
 * `legalApprovalRef` y `reviewDueAt` vigentes, y el alcance exacto (función, idioma,
 * proveedor). Es deliberado: una sola edición descuidada no debe abrir un país.
 */

import registryData from '@/config/markets/registry.json';
import type { CommercialFeature, MarketRegistry, MarketRegistryEntry, MarketStatus } from './gate';

interface RawMarket {
  marketId: string;
  name?: string | null;
  isoCountry?: string | null;
  status: string;
  approvedLocales?: string[];
  features?: Partial<Record<CommercialFeature, boolean>>;
  approvedProviders?: string[];
  reviewDueAt?: string | null;
  legalApprovalRef?: string | null;
}

const ALL_FEATURES: CommercialFeature[] = ['booking', 'whatsapp', 'marketing', 'asr', 'tts'];

const VALID_STATUSES: ReadonlySet<string> = new Set<MarketStatus>([
  'research_required', 'legal_review', 'technical_validation',
  'pilot_approved', 'production_approved', 'suspended',
]);

/**
 * Normaliza una entrada del fichero.
 *
 * Un `status` no reconocido se degrada a `research_required` en lugar de propagarse: ante
 * un dato corrupto o un valor nuevo sin implementar, lo seguro es tratar el mercado como
 * no investigado.
 */
function normalise(raw: RawMarket): MarketRegistryEntry {
  const features = {} as Record<CommercialFeature, boolean>;
  for (const f of ALL_FEATURES) features[f] = raw.features?.[f] === true;

  return {
    marketId: raw.marketId,
    status: (VALID_STATUSES.has(raw.status) ? raw.status : 'research_required') as MarketStatus,
    approvedLocales: raw.approvedLocales ?? [],
    features,
    approvedProviders: raw.approvedProviders ?? [],
    reviewDueAt: raw.reviewDueAt ? new Date(raw.reviewDueAt) : null,
    legalApprovalRef: raw.legalApprovalRef ?? null,
  };
}

let cached: MarketRegistry | null = null;

/** Devuelve el registro de mercados, cacheado en memoria. */
export function loadMarketRegistry(): MarketRegistry {
  if (cached) return cached;

  const markets = (registryData as { markets: RawMarket[] }).markets ?? [];
  cached = new Map(markets.map((m) => [m.marketId, normalise(m)]));
  return cached;
}

/** Solo para pruebas: olvida la caché. */
export function resetMarketRegistryCache(): void {
  cached = null;
}
