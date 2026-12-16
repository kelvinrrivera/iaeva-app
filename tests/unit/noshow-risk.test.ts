import { describe, expect, it } from 'vitest';
import { noShowRisk, HIGH, MEDIUM, type RiskInput } from '@/lib/noshow/risk';
import { parseConfirmPayload, confirmText } from '@/lib/noshow/confirm';
import { buildDefaultTemplates } from '@/lib/whatsapp/template-seeder';

const base: RiskInput = {
  startTime: new Date('2026-12-20T14:00:00Z'),
  createdAt: new Date('2026-12-15T14:00:00Z'),
  source: 'whatsapp',
  patientConfirmedAt: null,
  history: { attended: 2, noShows: 0, lateCancels: 0 },
  shopNoShowRate: 0.1,
};

describe('noShowRisk', () => {
  it('paciente conocido, reserva reciente: riesgo bajo y sin motivos', () => {
    const r = noShowRisk(base);
    expect(r.level).toBe('low');
    expect(r.reasons).toEqual([]);
  });

  it('dos ausencias previas: riesgo alto, con el motivo explicado', () => {
    const r = noShowRisk({ ...base, history: { attended: 2, noShows: 2, lateCancels: 0 } });
    expect(r.score).toBeGreaterThanOrEqual(HIGH);
    expect(r.reasons[0]).toBe('Ha faltado 2 veces sin avisar');
  });

  it('primera visita reservada con más de un mes: riesgo medio o más', () => {
    const r = noShowRisk({ ...base, createdAt: new Date('2026-11-01T14:00:00Z'), history: { attended: 0, noShows: 0, lateCancels: 0 } });
    expect(r.score).toBeGreaterThanOrEqual(MEDIUM);
    expect(r.reasons).toContain('Primera visita');
    expect(r.reasons.some((x) => x.includes('semanas de antelación'))).toBe(true);
  });

  it('confirmar la cita reduce el riesgo a un tercio', () => {
    const risky = { ...base, history: { attended: 1, noShows: 2, lateCancels: 1 } };
    const before = noShowRisk(risky);
    const after = noShowRisk({ ...risky, patientConfirmedAt: new Date() });
    expect(after.score).toBe(Math.round(before.score / 3));
    expect(after.reasons[0]).toBe('Ha confirmado la cita');
  });

  it('paciente habitual sin faltas resta riesgo', () => {
    expect(noShowRisk({ ...base, history: { attended: 5, noShows: 0, lateCancels: 0 } }).score)
      .toBeLessThan(noShowRisk(base).score);
  });

  it('se queda entre 0 y 100', () => {
    const r = noShowRisk({ ...base, shopNoShowRate: 1, createdAt: new Date('2026-01-01'), history: { attended: 0, noShows: 9, lateCancels: 9 } });
    expect(r.score).toBeLessThanOrEqual(100);
  });
});

describe('confirmación del día antes', () => {
  it('lee los botones', () => {
    expect(parseConfirmPayload('confirm:yes:abc')).toEqual({ action: 'yes', appointmentId: 'abc' });
    expect(parseConfirmPayload('confirm:change:abc')).toEqual({ action: 'change', appointmentId: 'abc' });
    expect(parseConfirmPayload('gapfill:yes:abc')).toBeNull();
  });

  it('el texto usa la hora de la clínica', () => {
    const t = confirmText({ clientName: 'Ana López', serviceName: 'Limpieza', startTime: new Date('2026-12-18T14:00:00Z') },
      { timeZone: 'Europe/Madrid', country: 'ES' }, 'Clínica Sol');
    expect(t).toContain('Ana');
    expect(t).toContain('15:00');
    expect(t).toContain('¿Nos confirmas que vienes?');
  });

  it('la plantilla existe con tres variables', () => {
    const t = buildDefaultTemplates('X', 'DENTAL_CLINIC').find((x) => x.purpose === 'appointment_confirm_request')!;
    expect(Object.keys(t.variables)).toEqual(['1', '2', '3']);
    expect(t.bodyText).toContain('Responde SÍ');
  });
});
