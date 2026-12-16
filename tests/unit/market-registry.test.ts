/**
 * T07 — El registro de mercados no activa nada por defecto.
 *
 * El plan maestro lo exige: «todos empiezan `research_required`, nunca aprobados por
 * defecto», y 03-CUMPLIMIENTO §10 es explícito: «**ninguno está jurídicamente aprobado por
 * esta investigación**».
 *
 * Esta prueba es un cerrojo: si alguien edita `config/markets/registry.json` y activa un
 * país sin expediente, la suite falla. Sin ella, abrir un mercado sería tan fácil como
 * cambiar un `false` por un `true` en un fichero de configuración.
 */

import { describe, it, expect } from 'vitest';
import { loadMarketRegistry } from '@/lib/compliance/registry';
import { evaluateMarket, type CommercialFeature } from '@/lib/compliance/gate';

const registry = loadMarketRegistry();
const NOW = new Date('2026-09-21T12:00:00Z');
const FEATURES: CommercialFeature[] = ['booking', 'whatsapp', 'marketing', 'asr', 'tts'];

describe('registro de mercados', () => {
  it('contiene los 53 mercados de la matriz jurídica', () => {
    expect(registry.size).toBe(53);
  });

  it('incluye los mercados del orden de trabajo propuesto', () => {
    // ES, DO, MX y CO son prioridad de desarrollo — no permiso de venta.
    for (const code of ['ES', 'DO', 'MX', 'CO', 'BR', 'PR']) {
      expect(registry.has(code), `falta el mercado ${code}`).toBe(true);
    }
  });

  // ── Mercados abiertos ──────────────────────────────────────────────────────
  //
  // D-13 (2026-09-23) abrió República Dominicana. Estos tests dejaron de afirmar «ninguno»
  // y pasan a afirmar «solo éste»: la lista es explícita a propósito, para que añadir un
  // mercado exija tocar esta prueba y no pueda colarse en un cambio de configuración.
  const ABIERTOS = ['AR', 'CL', 'CO', 'CR', 'DO', 'EC', 'ES', 'GT', 'HN', 'MX', 'PA', 'PE', 'PY', 'SV', 'UY'];

  it('solo los mercados de la lista explícita están abiertos', () => {
    // `pilot_approved`, no `production_approved`: es el primer mercado y opera bajo
    // piloto. `approved` a secas no existe en `MarketStatus` — el registro lo rechazaría y
    // caería a `research_required`, que es el comportamiento correcto ante un valor que no
    // reconoce.
    const abiertos = [...registry.values()]
      .filter((m) => m.status === 'pilot_approved' || m.status === 'production_approved')
      .map((m) => m.marketId)
      .sort();

    expect(
      abiertos,
      `mercados abiertos sin figurar en la lista de esta prueba: ${abiertos.join(', ')}`,
    ).toEqual(ABIERTOS);
  });

  it('todo mercado abierto tiene expediente de aprobación', () => {
    // El campo que responde «¿quién lo autorizó y dónde consta?». Abrir sin él deja una
    // activación sin trazabilidad, que es el fallo que este registro existe para evitar.
    for (const id of ABIERTOS) {
      const m = registry.get(id)!;
      expect(m.legalApprovalRef, `${id} abierto sin legalApprovalRef`).toBeTruthy();
      expect(m.legalApprovalRef!.length).toBeGreaterThan(20);
    }
  });

  it('todo mercado abierto tiene fecha de revisión', () => {
    // Una aprobación sin caducidad se convierte en una que nadie vuelve a mirar.
    for (const id of ABIERTOS) {
      expect(registry.get(id)!.reviewDueAt, `${id} sin reviewDueAt`).not.toBeNull();
    }
  });

  it('ningún mercado CERRADO tiene aprobación, funciones ni idiomas', () => {
    // La comprobación que de verdad protege: abrir uno no puede arrastrar a los demás.
    const cerrados = [...registry.values()].filter((m) => !ABIERTOS.includes(m.marketId));

    expect(cerrados).toHaveLength(53 - ABIERTOS.length);

    for (const m of cerrados) {
      expect(m.legalApprovalRef, `${m.marketId} cerrado con aprobación`).toBeNull();
      expect(m.approvedLocales, `${m.marketId} cerrado con idiomas`).toEqual([]);
      expect(m.approvedProviders, `${m.marketId} cerrado con proveedores`).toEqual([]);
      for (const f of FEATURES) {
        expect(m.features[f], `${m.marketId} cerrado con ${f} activo`).toBe(false);
      }
    }
  });

  it('el marketing NO está activado en ningún mercado, ni en los abiertos', () => {
    // D-13 autoriza gestión administrativa, no envío promocional: son finalidades
    // distintas con bases legales distintas. Activarlo «de paso» convertiría una
    // solicitud de cita en permiso de marketing.
    for (const m of registry.values()) {
      expect(m.features.marketing, `${m.marketId} con marketing activo`).toBe(false);
    }
  });
});

describe('ninguna función comercial está habilitada en ningún mercado', () => {
  it('evaluateMarket bloquea las 5 funciones en los 53 mercados', () => {
    const permitidos: string[] = [];

    for (const marketId of registry.keys()) {
      for (const feature of FEATURES) {
        const d = evaluateMarket(
          { market: marketId, feature, locale: 'es', provider: 'meta' },
          NOW,
          registry,
        );
        if (d.allowed) permitidos.push(`${marketId}/${feature}`);
      }
    }

    expect(
      permitidos,
      `combinaciones habilitadas sin aprobación: ${permitidos.join(', ')}`,
    ).toEqual([]);
  });

  it('España se abrió por decisión expresa (D-15), no por tener RGPD implementado', () => {
    // Aviso del plan (T07): «no activar ES por tener RGPD implementado». Se abrió por
    // decisión del propietario, que consta en el expediente.
    expect(registry.get('ES')!.legalApprovalRef).toMatch(/D-15/);
  });

  it('un mercado cerrado sigue rechazado', () => {
    const d = evaluateMarket(
      { market: 'BO', feature: 'booking', locale: 'es-BO', provider: 'meta' },
      NOW,
      registry,
    );
    expect(d.allowed).toBe(false);
    expect(d.reasonCodes).toContain('MARKET_NOT_APPROVED');
  });
});

describe('los derechos siguen disponibles en todos los mercados', () => {
  it('acceso, exportación, incidentes y soporte funcionan en los 53', () => {
    const bloqueados: string[] = [];

    for (const marketId of registry.keys()) {
      for (const feature of ['privacy_request', 'data_export', 'incident_response', 'support'] as const) {
        const d = evaluateMarket(
          { market: marketId, feature, locale: 'es', provider: 'meta' },
          NOW,
          registry,
        );
        if (!d.allowed) bloqueados.push(`${marketId}/${feature}`);
      }
    }

    expect(
      bloqueados,
      `cerrar un mercado no puede quitar derechos: ${bloqueados.join(', ')}`,
    ).toEqual([]);
  });
});
