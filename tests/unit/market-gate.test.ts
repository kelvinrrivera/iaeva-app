/**
 * T07 — Motor de políticas de mercado (`evaluateMarket`).
 *
 * Es la puerta que impide vender o activar funciones en un país que no ha completado su
 * expediente. El plan maestro es tajante: «País habilitado = evidencia técnica + jurídica
 * + cultural + operativa; todos empiezan `research_required`, nunca aprobados por defecto».
 *
 * Principio de diseño: **falla cerrado**. Un mercado desconocido, una aprobación caducada o
 * una combinación (función, idioma, proveedor) no cubierta por la aprobación bloquean. No
 * se «deduce» permiso de nada: ni del idioma, ni de que exista una ley implementada para
 * otro país, ni de que un mercado vecino esté aprobado.
 *
 * Contrapartida igual de importante: bloquear la **venta** no puede bloquear los
 * **derechos**. El plan lo exige (T07): la falta de aprobación «no bloquea exportación,
 * derechos ni atención de incidente». Un país cerrado no puede dejar a sus pacientes sin
 * poder ejercer acceso o supresión.
 */

import { describe, it, expect } from 'vitest';
import {
  evaluateMarket,
  type MarketRegistryEntry,
  type ReleaseScope,
} from '@/lib/compliance/gate';

const NOW = new Date('2026-09-21T12:00:00Z');

/** Mercado sin aprobación: el estado inicial de los 53 del registro. */
const unapproved: MarketRegistryEntry = {
  marketId: 'GT',
  status: 'research_required',
  approvedLocales: [],
  features: { booking: false, whatsapp: false, marketing: false, asr: false, tts: false },
  approvedProviders: [],
  reviewDueAt: null,
  legalApprovalRef: null,
};

/** Mercado con aprobación vigente y alcance acotado. */
const approved: MarketRegistryEntry = {
  marketId: 'DO',
  status: 'production_approved',
  approvedLocales: ['es-DO'],
  features: { booking: true, whatsapp: true, marketing: false, asr: true, tts: false },
  approvedProviders: ['meta'],
  reviewDueAt: new Date('2027-01-01T00:00:00Z'),
  legalApprovalRef: 'docs/compliance/markets/DO.md#acta-2026-09',
};

const scope = (over: Partial<ReleaseScope> = {}): ReleaseScope => ({
  market: 'DO',
  feature: 'booking',
  locale: 'es-DO',
  provider: 'meta',
  ...over,
});

const registry = (...entries: MarketRegistryEntry[]) =>
  new Map(entries.map((e) => [e.marketId, e]));

describe('evaluateMarket — falla cerrado', () => {
  it('bloquea un mercado sin aprobación', () => {
    const d = evaluateMarket(scope({ market: 'GT' }), NOW, registry(unapproved));
    expect(d.allowed).toBe(false);
    expect(d.reasonCodes).toContain('MARKET_NOT_APPROVED');
  });

  it('bloquea un mercado que no existe en el registro', () => {
    // Un código nuevo o mal escrito no puede interpretarse como permiso.
    const d = evaluateMarket(scope({ market: 'XX' }), NOW, registry(approved));
    expect(d.allowed).toBe(false);
    expect(d.reasonCodes).toContain('MARKET_UNKNOWN');
  });

  it('bloquea con un registro vacío', () => {
    const d = evaluateMarket(scope(), NOW, new Map());
    expect(d.allowed).toBe(false);
  });

  it('NO deduce aprobación de que otro mercado la tenga', () => {
    // España tiene RGPD implementado; eso no habilita Guatemala.
    const es: MarketRegistryEntry = { ...approved, marketId: 'ES', approvedLocales: ['es-ES'] };
    const d = evaluateMarket(scope({ market: 'GT', locale: 'es-ES' }), NOW, registry(es, unapproved));
    expect(d.allowed).toBe(false);
  });
});

describe('evaluateMarket — alcance exacto de la aprobación', () => {
  it('permite la combinación aprobada', () => {
    const d = evaluateMarket(scope(), NOW, registry(approved));
    expect(d.allowed).toBe(true);
    expect(d.reasonCodes).toEqual([]);
  });

  it('bloquea una función no aprobada aunque el mercado lo esté', () => {
    // DO tiene booking aprobado pero marketing no.
    const d = evaluateMarket(scope({ feature: 'marketing' }), NOW, registry(approved));
    expect(d.allowed).toBe(false);
    expect(d.reasonCodes).toContain('FEATURE_NOT_APPROVED');
  });

  it('bloquea un idioma no aprobado', () => {
    // Hablar otro idioma no amplía la aprobación: el locale no determina jurisdicción,
    // pero sí debe estar dentro del alcance revisado.
    const d = evaluateMarket(scope({ locale: 'en-US' }), NOW, registry(approved));
    expect(d.allowed).toBe(false);
    expect(d.reasonCodes).toContain('LOCALE_NOT_APPROVED');
  });

  it('bloquea un proveedor no aprobado', () => {
    // Cambiar de proveedor cambia las transferencias de datos: exige nueva revisión.
    const d = evaluateMarket(scope({ provider: 'twilio' }), NOW, registry(approved));
    expect(d.allowed).toBe(false);
    expect(d.reasonCodes).toContain('PROVIDER_NOT_APPROVED');
  });

  it('acumula todos los motivos, no solo el primero', () => {
    // Quien opera necesita la lista completa para saber qué falta.
    const d = evaluateMarket(
      scope({ feature: 'marketing', locale: 'en-US', provider: 'twilio' }),
      NOW,
      registry(approved),
    );
    expect(d.reasonCodes).toContain('FEATURE_NOT_APPROVED');
    expect(d.reasonCodes).toContain('LOCALE_NOT_APPROVED');
    expect(d.reasonCodes).toContain('PROVIDER_NOT_APPROVED');
  });
});

describe('evaluateMarket — caducidad de la revisión', () => {
  it('bloquea cuando la fecha de revisión ha pasado', () => {
    const caducado = { ...approved, reviewDueAt: new Date('2026-09-01T00:00:00Z') };
    const d = evaluateMarket(scope(), NOW, registry(caducado));
    expect(d.allowed).toBe(false);
    expect(d.reasonCodes).toContain('REVIEW_EXPIRED');
  });

  it('permite justo antes del vencimiento', () => {
    const casi = { ...approved, reviewDueAt: new Date('2026-09-21T12:00:01Z') };
    expect(evaluateMarket(scope(), NOW, registry(casi)).allowed).toBe(true);
  });

  it('bloquea si la aprobación no tiene fecha de revisión', () => {
    // Una aprobación sin caducidad es una aprobación que nadie volverá a mirar.
    const sinFecha = { ...approved, reviewDueAt: null };
    const d = evaluateMarket(scope(), NOW, registry(sinFecha));
    expect(d.allowed).toBe(false);
    expect(d.reasonCodes).toContain('REVIEW_EXPIRED');
  });

  it('bloquea si falta la referencia de aprobación jurídica', () => {
    // Sin expediente que la respalde, el estado "aprobado" es solo una fila editada.
    const sinRef = { ...approved, legalApprovalRef: null };
    const d = evaluateMarket(scope(), NOW, registry(sinRef));
    expect(d.allowed).toBe(false);
    expect(d.reasonCodes).toContain('LEGAL_APPROVAL_MISSING');
  });
});

describe('evaluateMarket — bloquear la venta no bloquea los derechos', () => {
  // T07: la falta de aprobación «no bloquea exportación, derechos ni atención de incidente».
  const derechos = ['privacy_request', 'data_export', 'incident_response', 'support'] as const;

  for (const feature of derechos) {
    it(`permite "${feature}" en un mercado sin aprobar`, () => {
      const d = evaluateMarket(
        { market: 'GT', feature, locale: 'es-GT', provider: 'meta' },
        NOW,
        registry(unapproved),
      );
      expect(
        d.allowed,
        `cerrar un mercado no puede dejar a sus pacientes sin ${feature}`,
      ).toBe(true);
    });
  }

  it('permite los derechos incluso con la revisión caducada', () => {
    const caducado = { ...approved, reviewDueAt: new Date('2020-01-01T00:00:00Z') };
    const d = evaluateMarket(
      { market: 'DO', feature: 'privacy_request', locale: 'es-DO', provider: 'meta' },
      NOW,
      registry(caducado),
    );
    expect(d.allowed).toBe(true);
  });

  it('permite los derechos en un mercado desconocido', () => {
    const d = evaluateMarket(
      { market: 'XX', feature: 'data_export', locale: 'es', provider: 'meta' },
      NOW,
      new Map(),
    );
    expect(d.allowed).toBe(true);
  });
});

describe('evaluateMarket — trazabilidad de la decisión', () => {
  it('toda decisión indica la versión de política aplicada', () => {
    const d = evaluateMarket(scope(), NOW, registry(approved));
    expect(d.policyVersion).toBeTruthy();
  });

  it('la decisión no expone datos internos del expediente', () => {
    const d = evaluateMarket(scope(), NOW, registry(approved));
    // La referencia al dossier es interna; no debe viajar en una decisión que puede
    // acabar en una respuesta de API.
    expect(JSON.stringify(d)).not.toContain('docs/compliance');
  });
});
