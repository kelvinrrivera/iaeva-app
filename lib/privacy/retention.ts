/**
 * Política de retención por categoría (T20).
 *
 * El plan es claro sobre qué **no** debe hacer este módulo: los plazos que contiene son
 * «defaults de ingeniería propuestos… no son plazos legales: el dossier debe confirmarlos
 * o sustituirlos antes de uso real».
 *
 * Por eso cada categoría lleva `legallyConfirmed`, hoy `false` en todas. `retentionFor`
 * devuelve ese dato junto al plazo, para que quien lo use sepa que está aplicando una
 * propuesta técnica y no una obligación verificada.
 *
 * Dos reglas de diseño:
 *
 * **1. Las categorías no heredan TTL unas de otras.** Una cita no se borra porque el chat
 * caduque a los 30 días: son tratamientos distintos con plazos distintos. El plan lo
 * exige: «Separar citas/documentación administrativa, facturas, consentimientos mínimos y
 * auditoría: no heredan TTL del chat».
 *
 * **2. Sin plazo aprobado, no se borra.** Un `ttl` nulo significa «no hay periodo
 * decidido», no «borrar ya». Borrar por defecto destruiría facturas o pruebas de
 * consentimiento cuya conservación puede ser obligatoria.
 */

import retentionConfig from '@/config/retention.json';

export type RetentionCategory =
  | 'raw_audio'
  | 'chat_content'
  | 'operational_metadata'
  | 'appointments'
  | 'invoices'
  | 'consent_events'
  | 'audit_events'
  | 'privacy_requests';

export interface RetentionRule {
  category: RetentionCategory;
  /** Milisegundos de retención. `null` = sin plazo decidido; NO borrar. */
  ttlMs: number | null;
  /** ¿Lo ha confirmado una revisión jurídica? Hoy `false` en todas. */
  legallyConfirmed: boolean;
  rationale: string;
}

interface RawCategory {
  description: string;
  ttlHours?: number | null;
  ttlDays?: number | null;
  rationale: string;
  legallyConfirmed: boolean;
}

const CATEGORIES = (retentionConfig as { categories: Record<string, RawCategory> }).categories;

/**
 * Devuelve la regla de retención de una categoría.
 *
 * Una categoría desconocida se trata como «sin plazo»: ante un dato que no sabemos
 * clasificar, lo seguro es no borrarlo automáticamente y que alguien lo revise.
 */
export function retentionFor(category: RetentionCategory): RetentionRule {
  const raw = CATEGORIES[category];

  if (!raw) {
    return {
      category,
      ttlMs: null,
      legallyConfirmed: false,
      rationale: 'Categoría no registrada en config/retention.json. No se borra por defecto.',
    };
  }

  let ttlMs: number | null = null;
  if (typeof raw.ttlHours === 'number') ttlMs = raw.ttlHours * 60 * 60 * 1000;
  else if (typeof raw.ttlDays === 'number') ttlMs = raw.ttlDays * 24 * 60 * 60 * 1000;

  return {
    category,
    ttlMs,
    legallyConfirmed: raw.legallyConfirmed === true,
    rationale: raw.rationale,
  };
}

/**
 * ¿Un registro de esta categoría ya superó su periodo de retención?
 *
 * Devuelve `false` cuando no hay plazo decidido. Es deliberado: sin periodo aprobado no se
 * borra, porque borrar por defecto destruiría facturas o pruebas de consentimiento.
 */
export function isExpired(
  category: RetentionCategory,
  createdAt: Date,
  now: Date = new Date(),
): boolean {
  const rule = retentionFor(category);
  if (rule.ttlMs === null) return false;
  return now.getTime() - createdAt.getTime() > rule.ttlMs;
}

/** Categorías con plazo definido, es decir, las que un job de limpieza puede procesar. */
export function categoriesWithTtl(): RetentionCategory[] {
  return (Object.keys(CATEGORIES) as RetentionCategory[])
    .filter((c) => retentionFor(c).ttlMs !== null);
}

/**
 * Categorías cuyo plazo **no** ha sido confirmado jurídicamente.
 *
 * Hoy son todas. Sirve para que el informe de preparación de un mercado no pueda declarar
 * la retención como resuelta mientras siga habiendo plazos sin revisar.
 */
export function categoriesPendingLegalReview(): RetentionCategory[] {
  return (Object.keys(CATEGORIES) as RetentionCategory[])
    .filter((c) => !retentionFor(c).legallyConfirmed);
}
