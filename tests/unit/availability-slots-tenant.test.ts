/**
 * T05 / SEC-01 — `GET /api/availability/slots` respeta el tenant (DEF-005).
 *
 * La ruta está autenticada (`withAuth`), pero antes de esta corrección **no usaba el shop
 * de la sesión para nada**. Tres fallos en el mismo handler:
 *
 *   1. `professionalId` llegaba por query y se usaba tal cual, sin comprobar que
 *      perteneciera al shop de la sesión.
 *   2. `db.service.findUnique({ where: { id: serviceId } })` — sin filtro de `shopId`.
 *   3. `db.shop.findFirst()` — **tomaba una clínica arbitraria de toda la base de datos**,
 *      no la de la sesión. El horario de apertura aplicado podía ser el de otra clínica.
 *
 * Además, `professionalId` tenía como valor por defecto un identificador codificado
 * («Default for demo»), de modo que omitir el parámetro consultaba la agenda de un
 * profesional concreto de la base.
 *
 * Estas pruebas comprueban la validación pura extraída a `assertSlotsScope`, sin levantar
 * la ruta: el defecto está en qué se valida, no en el transporte HTTP.
 */

import { describe, it, expect } from 'vitest';
import { assertSlotsScope } from '@/lib/booking/slots-scope';

const SHOP = 'shop_propio';

describe('assertSlotsScope', () => {
  it('acepta profesional y servicio del propio shop', () => {
    const result = assertSlotsScope({
      shopId: SHOP,
      professional: { id: 'pro_1', shopId: SHOP },
      service: { id: 'svc_1', shopId: SHOP },
    });
    expect(result.ok).toBe(true);
  });

  it('rechaza un profesional de otro shop', () => {
    const result = assertSlotsScope({
      shopId: SHOP,
      professional: { id: 'pro_ajeno', shopId: 'shop_ajeno' },
      service: { id: 'svc_1', shopId: SHOP },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('NOT_FOUND');
  });

  it('rechaza un servicio de otro shop', () => {
    const result = assertSlotsScope({
      shopId: SHOP,
      professional: { id: 'pro_1', shopId: SHOP },
      service: { id: 'svc_ajeno', shopId: 'shop_ajeno' },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('NOT_FOUND');
  });

  it('rechaza cuando el profesional no existe', () => {
    const result = assertSlotsScope({
      shopId: SHOP,
      professional: null,
      service: { id: 'svc_1', shopId: SHOP },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // Mismo código que "es de otro shop": no se revela si el recurso existe.
    expect(result.code).toBe('NOT_FOUND');
  });

  it('rechaza cuando la sesión no tiene shop resuelto', () => {
    // Desde T04-b, `shopId` puede ser null si hay varias membresías sin elegir.
    // Sin tenant no se puede acotar nada: falla cerrado.
    const result = assertSlotsScope({
      shopId: null,
      professional: { id: 'pro_1', shopId: SHOP },
      service: { id: 'svc_1', shopId: SHOP },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('NO_TENANT');
  });

  it('no distingue "no existe" de "es de otro tenant" en el mensaje', () => {
    const ajeno = assertSlotsScope({
      shopId: SHOP,
      professional: { id: 'p', shopId: 'shop_ajeno' },
      service: { id: 's', shopId: SHOP },
    });
    const inexistente = assertSlotsScope({
      shopId: SHOP,
      professional: null,
      service: { id: 's', shopId: SHOP },
    });

    expect(ajeno.ok).toBe(false);
    expect(inexistente.ok).toBe(false);
    if (ajeno.ok || inexistente.ok) return;
    // Un mensaje distinto permitiría sondear qué identificadores existen.
    expect(ajeno.code).toBe(inexistente.code);
  });
});
