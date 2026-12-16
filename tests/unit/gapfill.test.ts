import { describe, expect, it } from 'vitest';
import {
  isTooLate, isWeakYes, offerTtlMinutes, parseOfferPayload, parseOfferReply, rankAdvanceCandidates,
  type AdvanceCandidate,
} from '@/lib/gapfill/policy';
import { buildDemandProfile, hardToFillBonus, isTypicalPeakHour, MAX_BONUS, MIN_SAMPLE, zonedWeekdayHour } from '@/lib/gapfill/demand';
import { fmtDay, fmtTime, offerTemplateVariables, offerText } from '@/lib/gapfill/messages';
import { buildDefaultTemplates } from '@/lib/whatsapp/template-seeder';

const slot = { startTime: new Date('2026-12-18T14:00:00Z'), professionalId: 'p1' };
const cand = (id: string, iso: string, over: Partial<AdvanceCandidate> = {}): AdvanceCandidate => ({
  appointmentId: id, clientId: `c-${id}`, phone: '18095550100', name: 'Ana', serviceId: 's1',
  professionalId: 'p1', startTime: new Date(iso), occupiedMinutes: 30, advanceOptInAt: null, ...over,
});

describe('rankAdvanceCandidates', () => {
  const rules = { minGainMinutes: 720 };

  it('ofrece primero a la cita más lejana', () => {
    const r = rankAdvanceCandidates(
      [cand('a', '2026-12-20T14:00:00Z'), cand('b', '2026-12-28T14:00:00Z'), cand('c', '2026-12-22T14:00:00Z')],
      slot, rules, new Set(), new Set(),
    );
    expect(r.map((c) => c.appointmentId)).toEqual(['b', 'c', 'a']);
  });

  it('descarta a quien gana menos del adelanto mínimo, otro profesional o sin teléfono', () => {
    const r = rankAdvanceCandidates(
      [
        cand('cerca', '2026-12-18T20:00:00Z'), // 6 h de ganancia < 12 h
        cand('otro', '2026-12-25T14:00:00Z', { professionalId: 'p2' }),
        cand('sintel', '2026-12-25T14:00:00Z', { phone: ' ' }),
        cand('ok', '2026-12-19T02:00:00Z'), // justo 12 h
      ],
      slot, rules, new Set(), new Set(),
    );
    expect(r.map((c) => c.appointmentId)).toEqual(['ok']);
  });

  it('excluye a quien ya rechazó este horario y a quien tiene otra oferta viva', () => {
    const r = rankAdvanceCandidates(
      [cand('a', '2026-12-20T14:00:00Z'), cand('b', '2026-12-21T14:00:00Z'), cand('c', '2026-12-22T14:00:00Z')],
      slot, rules, new Set(['c']), new Set(['c-b']),
    );
    expect(r.map((c) => c.appointmentId)).toEqual(['a']);
  });

  it('a igual fecha, gana quien pidió el aviso antes', () => {
    const r = rankAdvanceCandidates(
      [
        cand('tarde', '2026-12-20T14:00:00Z', { advanceOptInAt: new Date('2026-12-10T00:00:00Z') }),
        cand('pronto', '2026-12-20T14:00:00Z', { advanceOptInAt: new Date('2026-12-01T00:00:00Z') }),
      ],
      slot, rules, new Set(), new Set(),
    );
    expect(r[0].appointmentId).toBe('pronto');
  });
});

describe('offerTtlMinutes e isTooLate', () => {
  const now = new Date('2026-12-18T10:00:00Z');
  const rules = { ttlMinutes: 30, minNoticeMinutes: 120 };

  it('usa el plazo de la clínica si hay tiempo', () => {
    expect(offerTtlMinutes(new Date('2026-12-19T10:00:00Z'), now, rules)).toBe(30);
  });
  it('lo acorta para que quepan tres turnos antes del margen', () => {
    // 3 h hasta el horario − 2 h de margen = 60 min → 20 min por persona.
    expect(offerTtlMinutes(new Date('2026-12-18T13:00:00Z'), now, rules)).toBe(20);
  });
  it('nunca baja de 10 minutos', () => {
    expect(offerTtlMinutes(new Date('2026-12-18T12:10:00Z'), now, rules)).toBe(10);
  });
  it('deja de ofrecer dentro del margen mínimo', () => {
    expect(isTooLate(new Date('2026-12-18T11:59:00Z'), now, 120)).toBe(true);
    expect(isTooLate(new Date('2026-12-18T12:00:00Z'), now, 120)).toBe(false);
  });
});

describe('parseOfferReply', () => {
  it.each([
    ['Sí', 'yes'], ['si!!', 'yes'], ['SÍ, por favor', 'yes'], ['👍', 'yes'], ['👍🏽', 'yes'],
    ['Sí, adelantar', 'yes'], ['dale', 'yes'], ['No', 'no'], ['no gracias', 'no'], ['👎', 'no'],
    ['No, mantener', 'no'], ['Me quedo con la mía', 'no'],
  ])('«%s» → %s', (text, expected) => {
    expect(parseOfferReply(text)).toBe(expected);
  });

  it.each(['sí, pero el jueves', '¿a qué hora es?', 'quiero cancelar', '', 'hola'])(
    '«%s» no es una respuesta a la oferta', (text) => {
      expect(parseOfferReply(text)).toBeNull();
    },
  );

  it('los asentimientos genéricos son débiles; el sí explícito no', () => {
    expect(isWeakYes('Perfecto')).toBe(true);
    expect(isWeakYes('ok')).toBe(true);
    expect(isWeakYes('Sí')).toBe(false);
    expect(isWeakYes('adelantar')).toBe(false);
  });
});

describe('parseOfferPayload', () => {
  it('lee los botones de la oferta', () => {
    expect(parseOfferPayload('gapfill:yes:abc123')).toEqual({ reply: 'yes', offerId: 'abc123' });
    expect(parseOfferPayload('gapfill:no:abc_1-2')).toEqual({ reply: 'no', offerId: 'abc_1-2' });
  });
  it('ignora otros botones y payloads mal formados', () => {
    expect(parseOfferPayload('confirm:abc')).toBeNull();
    expect(parseOfferPayload('gapfill:maybe:abc')).toBeNull();
    expect(parseOfferPayload('gapfill:yes:a b')).toBeNull();
    expect(parseOfferPayload(null)).toBeNull();
  });
});

describe('perfil de demanda', () => {
  const TZ = 'America/Santo_Domingo'; // UTC−4

  it('agrupa por día de la semana y hora en la zona de la clínica', () => {
    // Jueves 17 de diciembre de 2026, 13:30 UTC = 9:30 en Santo Domingo.
    expect(zonedWeekdayHour(new Date('2026-12-17T13:30:00Z'), TZ)).toEqual({ weekday: 4, hour: 9 });
    expect(zonedWeekdayHour(new Date('2026-12-17T03:30:00Z'), TZ)).toEqual({ weekday: 3, hour: 23 });
  });

  it('sin historial suficiente, empuja las horas fuera de la franja típica', () => {
    const p = buildDemandProfile([], TZ);
    expect(isTypicalPeakHour(10)).toBe(true);
    expect(hardToFillBonus(p, 4, 10)).toBe(0);
    expect(hardToFillBonus(p, 4, 12)).toBe(MAX_BONUS / 2);
    expect(hardToFillBonus(null, 4, 18)).toBe(MAX_BONUS / 2);
  });

  it('con historial, el tramo más lleno no suma y el vacío suma el máximo', () => {
    // MIN_SAMPLE citas los jueves a las 9:00 locales y 10 a las 15:00.
    const starts = [
      ...Array.from({ length: MIN_SAMPLE }, () => new Date('2026-12-10T13:00:00Z')),
      ...Array.from({ length: 10 }, () => new Date('2026-12-10T19:00:00Z')),
    ];
    const p = buildDemandProfile(starts, TZ);
    expect(hardToFillBonus(p, 4, 9)).toBe(0);
    expect(hardToFillBonus(p, 4, 15)).toBe(Math.round(MAX_BONUS * (1 - 10 / MIN_SAMPLE)));
    expect(hardToFillBonus(p, 4, 17)).toBe(MAX_BONUS);
  });
});

describe('mensajes de la oferta', () => {
  const clock = { timeZone: 'America/Santo_Domingo', country: 'DO' };
  const advance = {
    kind: 'advance' as const, shopName: 'Clínica Sonrisa', clientName: 'María Pérez', serviceName: 'Limpieza',
    slotStart: new Date('2026-12-18T14:00:00Z'), currentStart: new Date('2026-12-28T19:30:00Z'), ttlMinutes: 20,
  };

  it('formatea en la hora de la clínica (12 h en RD, 24 h en España)', () => {
    expect(fmtTime(advance.slotStart, clock)).toMatch(/^10:00/);
    expect(fmtTime(advance.slotStart, { timeZone: 'Europe/Madrid', country: 'ES' })).toBe('15:00');
    expect(fmtDay(advance.slotStart, clock)).toContain('18');
  });

  it('las variables encajan con la plantilla de adelanto', () => {
    const v = offerTemplateVariables(advance, clock);
    expect(Object.keys(v)).toEqual(['1', '2', '3', '4', '5']);
    expect(v['1']).toBe('María');
    expect(v['4']).toContain('a las');
    expect(v['5']).toBe('20');
    const tpl = buildDefaultTemplates('Clínica Sonrisa', 'DENTAL_CLINIC').find((t) => t.purpose === 'slot_advance_offer')!;
    expect(Object.keys(tpl.variables)).toEqual(Object.keys(v));
  });

  it('las variables encajan con la plantilla de lista de espera', () => {
    const v = offerTemplateVariables({ ...advance, kind: 'waitlist', currentStart: undefined }, clock);
    expect(v['2']).toBe('Limpieza');
    const tpl = buildDefaultTemplates('Clínica Sonrisa', 'DENTAL_CLINIC').find((t) => t.purpose === 'waitlist_slot_offer')!;
    expect(Object.keys(tpl.variables)).toEqual(Object.keys(v));
  });

  it('el texto de la conversación abierta dice cuánto se guarda y a qué cita sustituye', () => {
    const t = offerText(advance, clock);
    expect(t).toContain('María');
    expect(t).toContain('20 minutos');
    expect(t).toContain('antes de tu cita');
  });

  it('la plantilla de adelanto concuerda con el género del servicio', () => {
    const dental = buildDefaultTemplates('X', 'DENTAL_CLINIC').find((t) => t.purpose === 'slot_advance_offer')!;
    const estetica = buildDefaultTemplates('X', 'AESTHETIC_CENTER').find((t) => t.purpose === 'slot_advance_offer')!;
    expect(dental.bodyText).toContain('adelantarla');
    expect(estetica.bodyText).toContain('adelantarlo');
    expect(dental.category).toBe('UTILITY');
  });
});
