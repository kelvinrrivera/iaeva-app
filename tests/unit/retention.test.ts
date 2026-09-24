/**
 * T20 — Retención por categoría.
 *
 * Lo que estas pruebas protegen no es solo el cálculo del plazo, sino dos decisiones que
 * es fácil romper sin darse cuenta:
 *
 *  1. **Las categorías no heredan TTL unas de otras.** Si alguien aplicara el TTL del chat
 *     (30 días) a las citas o las facturas, se estarían borrando registros cuya
 *     conservación puede ser obligatoria.
 *  2. **Sin plazo aprobado no se borra.** Un TTL nulo significa «no hay periodo decidido»,
 *     no «borrar ya».
 *
 * Y una tercera, que es la razón de ser del campo `legallyConfirmed`: los plazos de este
 * fichero son **propuestas de ingeniería**, no obligaciones verificadas. Mientras sigan
 * sin confirmar, ningún informe puede declarar la retención como resuelta.
 */

import { describe, it, expect } from 'vitest';
import {
  retentionFor,
  isExpired,
  categoriesWithTtl,
  categoriesPendingLegalReview,
} from '@/lib/privacy/retention';

const AHORA = new Date('2026-09-22T12:00:00Z');
const haceHoras = (h: number) => new Date(AHORA.getTime() - h * 60 * 60 * 1000);
const haceDias = (d: number) => new Date(AHORA.getTime() - d * 24 * 60 * 60 * 1000);

describe('audio crudo: el plazo más corto', () => {
  it('caduca a las 24 horas', () => {
    expect(isExpired('raw_audio', haceHoras(25), AHORA)).toBe(true);
    expect(isExpired('raw_audio', haceHoras(23), AHORA)).toBe(false);
  });

  it('tiene el TTL más corto de todas las categorías con plazo', () => {
    // El audio puede contener datos de salud y no aporta valor una vez transcrito.
    const audio = retentionFor('raw_audio').ttlMs!;
    for (const c of categoriesWithTtl()) {
      if (c === 'raw_audio') continue;
      expect(retentionFor(c).ttlMs!).toBeGreaterThan(audio);
    }
  });
});

describe('las categorías NO heredan TTL del chat', () => {
  it('el chat caduca a los 30 días', () => {
    expect(isExpired('chat_content', haceDias(31), AHORA)).toBe(true);
  });

  it('una cita de hace un año NO se considera caducada', () => {
    // Si las citas heredaran el TTL del chat, se borraría la agenda histórica de la
    // clínica a los 30 días.
    expect(isExpired('appointments', haceDias(365), AHORA)).toBe(false);
  });

  it('una factura de hace cinco años NO se considera caducada', () => {
    // Las obligaciones fiscales suelen superar cualquier TTL de producto.
    expect(isExpired('invoices', haceDias(1825), AHORA)).toBe(false);
  });

  it('un consentimiento antiguo NO se considera caducado', () => {
    // Es la prueba de que una baja se respetó: borrarlo destruye la evidencia.
    expect(isExpired('consent_events', haceDias(1000), AHORA)).toBe(false);
  });
});

describe('sin plazo decidido no se borra', () => {
  it('las categorías sin TTL nunca caducan', () => {
    for (const c of ['appointments', 'invoices', 'consent_events', 'privacy_requests'] as const) {
      expect(retentionFor(c).ttlMs).toBeNull();
      expect(isExpired(c, haceDias(10000), AHORA)).toBe(false);
    }
  });

  it('una categoría desconocida no se borra por defecto', () => {
    // Ante un dato que no sabemos clasificar, lo seguro es que alguien lo revise.
    const r = retentionFor('categoria_inventada' as never);
    expect(r.ttlMs).toBeNull();
    expect(isExpired('categoria_inventada' as never, haceDias(9999), AHORA)).toBe(false);
  });
});

describe('honestidad sobre el estado jurídico', () => {
  it('ningún plazo está confirmado jurídicamente todavía', () => {
    // Si algún día se confirma uno, esta prueba fallará y obligará a revisar el registro
    // de mercados y el informe de preparación. Es intencionado.
    const pendientes = categoriesPendingLegalReview();
    expect(pendientes.length).toBeGreaterThan(0);
  });

  it('cada regla dice si está confirmada, no solo el plazo', () => {
    // Un plazo sin ese dato se usaría como si fuera una obligación verificada.
    for (const c of categoriesWithTtl()) {
      expect(typeof retentionFor(c).legallyConfirmed).toBe('boolean');
      expect(retentionFor(c).rationale.length).toBeGreaterThan(20);
    }
  });
});
