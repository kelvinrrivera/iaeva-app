/**
 * T39 — Elegibilidad y orden de la lista de espera.
 *
 * Dos afirmaciones que estas pruebas existen para defender:
 *
 *  1. **El orden es antigüedad, y solo antigüedad.** No urgencia aparente, no plan
 *     contratado, no historial. Ordenar por urgencia sería triaje hecho por un sistema
 *     administrativo a partir de palabras sueltas, y premiaría a quien sabe qué escribir
 *     para adelantar puesto.
 *
 *  2. **La antelación pedida no se recorta.** Un hueco para dentro de dos horas no es para
 *     quien pidió avisos con un día de margen, por muy libre que esté.
 */

import { describe, it, expect } from 'vitest';
import {
  isEligible,
  rankCandidates,
  selectForSlot,
  matchesWindows,
  parseWindows,
  type WaitlistCandidate,
  type OpenSlot,
  type SlotTimeContext,
} from '@/lib/waitlist/eligibility';

const AHORA = new Date('2026-09-22T12:00:00Z'); // martes
const horas = (n: number) => n * 3_600_000;
const dentroDe = (h: number) => new Date(AHORA.getTime() + horas(h));

const hueco = (over: Partial<OpenSlot> = {}): OpenSlot => ({
  professionalId: 'pro_1',
  serviceId: 'srv_1',
  locationId: 'loc_1',
  startTime: dentroDe(48),
  endTime: new Date(dentroDe(48).getTime() + 30 * 60_000),
  ...over,
});

const ctx = (over: Partial<SlotTimeContext> = {}): SlotTimeContext => ({
  dayOfWeek: 4,        // jueves
  minutesOfDay: 10 * 60, // 10:00
  now: AHORA,
  ...over,
});

const candidato = (over: Partial<WaitlistCandidate> = {}): WaitlistCandidate => ({
  id: 'w1',
  clientId: 'c1',
  serviceId: 'srv_1',
  professionalId: null,
  locationId: null,
  minNoticeHours: 2,
  windows: [],
  status: 'active',
  expiresAt: null,
  requestedAt: new Date('2026-09-01T00:00:00Z'),
  ...over,
});

describe('caso base', () => {
  it('un candidato compatible es elegible', () => {
    expect(isEligible(candidato(), hueco(), ctx())).toEqual({ eligible: true });
  });
});

describe('compatibilidad', () => {
  it('otro servicio no encaja', () => {
    const r = isEligible(candidato({ serviceId: 'srv_2' }), hueco(), ctx());
    expect(r).toEqual({ eligible: false, reason: 'service_mismatch' });
  });

  it('profesional distinto al pedido no encaja', () => {
    const r = isEligible(candidato({ professionalId: 'pro_9' }), hueco(), ctx());
    expect(r).toEqual({ eligible: false, reason: 'professional_mismatch' });
  });

  it('sin profesional preferido acepta cualquiera', () => {
    expect(isEligible(candidato({ professionalId: null }), hueco(), ctx()).eligible).toBe(true);
  });

  it('sede distinta a la pedida no encaja', () => {
    const r = isEligible(candidato({ locationId: 'loc_9' }), hueco(), ctx());
    expect(r).toEqual({ eligible: false, reason: 'location_mismatch' });
  });

  it('una entrada no activa no recibe ofertas', () => {
    const r = isEligible(candidato({ status: 'fulfilled' }), hueco(), ctx());
    expect(r).toEqual({ eligible: false, reason: 'not_active' });
  });

  it('una entrada caducada no recibe ofertas', () => {
    const r = isEligible(
      candidato({ expiresAt: new Date(AHORA.getTime() - 1000) }), hueco(), ctx(),
    );
    expect(r).toEqual({ eligible: false, reason: 'entry_expired' });
  });
});

describe('la antelación pedida no se recorta', () => {
  it('un hueco demasiado próximo no se ofrece', () => {
    // Pidió 24 horas de margen; el hueco es para dentro de 3.
    const r = isEligible(
      candidato({ minNoticeHours: 24 }),
      hueco({ startTime: dentroDe(3), endTime: dentroDe(3.5) }),
      ctx(),
    );
    expect(r).toEqual({ eligible: false, reason: 'insufficient_notice' });
  });

  it('justo en el límite sí se ofrece', () => {
    const r = isEligible(
      candidato({ minNoticeHours: 24 }),
      hueco({ startTime: dentroDe(24), endTime: dentroDe(24.5) }),
      ctx(),
    );
    expect(r.eligible).toBe(true);
  });

  it('un hueco en el pasado nunca se ofrece', () => {
    const r = isEligible(
      candidato({ minNoticeHours: 0 }),
      hueco({ startTime: new Date(AHORA.getTime() - horas(1)) }),
      ctx(),
    );
    expect(r).toEqual({ eligible: false, reason: 'insufficient_notice' });
  });
});

describe('franjas horarias', () => {
  it('sin franjas declaradas, cualquier hora vale', () => {
    expect(matchesWindows([], 4, 600, 30)).toBe(true);
  });

  it('dentro de la franja encaja', () => {
    expect(matchesWindows([{ dayOfWeek: 4, start: '09:00', end: '13:00' }], 4, 600, 30))
      .toBe(true);
  });

  it('otro día no encaja', () => {
    expect(matchesWindows([{ dayOfWeek: 2, start: '09:00', end: '13:00' }], 4, 600, 30))
      .toBe(false);
  });

  it('la cita entera debe caber, no solo su inicio', () => {
    // Empieza a las 12:50 dentro de la franja que acaba a las 13:00, pero dura 30 min.
    expect(matchesWindows([{ dayOfWeek: 4, start: '09:00', end: '13:00' }], 4, 770, 30))
      .toBe(false);
  });

  it('una franja mal formada no encaja en vez de interpretarse', () => {
    // Adivinar podría avisar a alguien a una hora que nunca aceptó.
    expect(matchesWindows([{ dayOfWeek: 4, start: '25:00', end: '13:00' }], 4, 600, 30))
      .toBe(false);
    expect(matchesWindows([{ dayOfWeek: 4, start: '13:00', end: '09:00' }], 4, 600, 30))
      .toBe(false);
  });

  it('basta con que encaje en una de varias franjas', () => {
    const w = [
      { dayOfWeek: 2, start: '09:00', end: '13:00' },
      { dayOfWeek: 4, start: '09:00', end: '13:00' },
    ];
    expect(matchesWindows(w, 4, 600, 30)).toBe(true);
  });
});

describe('franjas ilegibles no amplían la disponibilidad', () => {
  it('un JSON corrupto se marca como ilegible, no como «sin restricción»', () => {
    // Si devolviera [], un dato dañado ampliaría las franjas de la persona.
    expect(parseWindows('{no es json')).toEqual({ ok: false });
    expect(parseWindows('"texto"')).toEqual({ ok: false });
    expect(parseWindows('[{"dayOfWeek": "jueves"}]')).toEqual({ ok: false });
  });

  it('una lista vacía sí es «sin restricción»', () => {
    expect(parseWindows('[]')).toEqual({ ok: true, windows: [] });
  });

  it('parsea franjas válidas', () => {
    const r = parseWindows('[{"dayOfWeek":4,"start":"09:00","end":"13:00"}]');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.windows).toHaveLength(1);
  });

  it('una entrada mal formada invalida el conjunto', () => {
    // Descartarla en silencio dejaría a la persona con menos restricciones de las que puso.
    const r = parseWindows('[{"dayOfWeek":4,"start":"09:00","end":"13:00"},{"malo":1}]');
    expect(r).toEqual({ ok: false });
  });

  it('windows null excluye al candidato', () => {
    const r = isEligible(candidato({ windows: null }), hueco(), ctx());
    expect(r).toEqual({ eligible: false, reason: 'windows_unreadable' });
  });
});

describe('orden: antigüedad y nada más', () => {
  it('quien pidió antes va primero', () => {
    const viejo = candidato({ id: 'w1', requestedAt: new Date('2026-09-01T00:00:00Z') });
    const nuevo = candidato({ id: 'w2', requestedAt: new Date('2026-09-15T00:00:00Z') });

    expect(rankCandidates([nuevo, viejo]).map((c) => c.id)).toEqual(['w1', 'w2']);
  });

  it('el empate se desempata de forma determinista', () => {
    // Sin desempate estable, dos ejecuciones del mismo cálculo podrían ofrecer el hueco a
    // personas distintas y nadie sabría explicar por qué.
    const mismaFecha = new Date('2026-09-01T00:00:00Z');
    const a = candidato({ id: 'wA', requestedAt: mismaFecha });
    const b = candidato({ id: 'wB', requestedAt: mismaFecha });

    expect(rankCandidates([b, a]).map((c) => c.id)).toEqual(['wA', 'wB']);
    expect(rankCandidates([a, b]).map((c) => c.id)).toEqual(['wA', 'wB']);
  });

  it('el orden no cambia por ningún atributo del paciente', () => {
    // Mismo orden con datos distintos: no hay señal oculta que reordene.
    const base = new Date('2026-09-10T00:00:00Z');
    const primero = candidato({ id: 'w1', clientId: 'cliente_nuevo', requestedAt: base });
    const segundo = candidato({
      id: 'w2', clientId: 'cliente_antiguo',
      requestedAt: new Date(base.getTime() + 1000),
    });

    expect(rankCandidates([segundo, primero]).map((c) => c.id)).toEqual(['w1', 'w2']);
  });

  it('rankCandidates no muta la lista original', () => {
    const lista = [
      candidato({ id: 'w2', requestedAt: new Date('2026-09-15T00:00:00Z') }),
      candidato({ id: 'w1', requestedAt: new Date('2026-09-01T00:00:00Z') }),
    ];
    rankCandidates(lista);
    expect(lista.map((c) => c.id)).toEqual(['w2', 'w1']);
  });
});

describe('selección para un hueco', () => {
  it('filtra los no elegibles y ordena el resto', () => {
    const candidatos = [
      candidato({ id: 'w3', requestedAt: new Date('2026-09-20T00:00:00Z') }),
      candidato({ id: 'w_otro_servicio', serviceId: 'srv_9' }),
      candidato({ id: 'w1', requestedAt: new Date('2026-09-01T00:00:00Z') }),
      candidato({ id: 'w_cancelado', status: 'cancelled' }),
      candidato({ id: 'w2', requestedAt: new Date('2026-09-10T00:00:00Z') }),
    ];

    const r = selectForSlot(candidatos, hueco(), ctx());
    expect(r.map((c) => c.id)).toEqual(['w1', 'w2', 'w3']);
  });

  it('devuelve la lista completa, no solo el primero', () => {
    // Si la primera persona no responde, la siguiente ya está determinada por la misma
    // regla, sin recalcular con otro criterio.
    const candidatos = [
      candidato({ id: 'w1', requestedAt: new Date('2026-09-01T00:00:00Z') }),
      candidato({ id: 'w2', requestedAt: new Date('2026-09-02T00:00:00Z') }),
    ];
    expect(selectForSlot(candidatos, hueco(), ctx())).toHaveLength(2);
  });

  it('sin candidatos compatibles devuelve vacío', () => {
    const r = selectForSlot([candidato({ serviceId: 'srv_9' })], hueco(), ctx());
    expect(r).toEqual([]);
  });
});
