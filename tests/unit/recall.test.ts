import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/database', () => ({ db: {} }));
import { intervalLabel, isDue, GRACE_DAYS } from '@/lib/recall/engine';
import { isOptOut } from '@/lib/privacy/opt-out';
import { buildDefaultTemplates } from '@/lib/whatsapp/template-seeder';

describe('intervalLabel', () => {
  it.each([[180, '6 meses'], [30, 'un mes'], [365, 'un año'], [14, '2 semanas'], [7, 'una semana'], [45, '45 días'], [90, '3 meses']])(
    '%i días → %s', (d, l) => expect(intervalLabel(d)).toBe(l),
  );
});

describe('isDue', () => {
  const attended = new Date('2026-06-01T10:00:00Z');
  it('toca a partir del día justo y durante el margen', () => {
    expect(isDue(attended, 180, new Date('2026-11-27T09:00:00Z'))).toBe(false);
    expect(isDue(attended, 180, new Date('2026-11-28T11:00:00Z'))).toBe(true);
    expect(isDue(attended, 180, new Date(attended.getTime() + (180 + GRACE_DAYS) * 86_400_000 + 1))).toBe(false);
  });
});

describe('isOptOut', () => {
  it.each(['BAJA', 'Stop', 'No me escribas más', 'darme de baja!', 'No quiero recibir más mensajes'])('«%s» es baja', (t) => {
    expect(isOptOut(t)).toBe(true);
  });
  it.each(['quiero cancelar mi cita', 'no puedo ir', 'baja la música', 'stop, espera, ¿a qué hora es?'])('«%s» no es baja', (t) => {
    expect(isOptOut(t)).toBe(false);
  });
});

describe('plantilla de revisión', () => {
  it('es comercial y ofrece la baja', () => {
    const t = buildDefaultTemplates('X', 'DENTAL_CLINIC').find((x) => x.purpose === 'recall_due')!;
    expect(t.category).toBe('MARKETING');
    expect(t.bodyText).toContain('responde BAJA');
  });
});
