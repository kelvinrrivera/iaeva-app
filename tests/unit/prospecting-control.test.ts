import { describe, expect, it } from 'vitest';
import { canRun, parseAdminAction, parseSettings, PROSPECTING_COUNTRY_OPTIONS } from '@/lib/prospecting/control';

describe('canRun', () => {
  it('encendido: busca, envía y contesta', () => {
    expect(['discover', 'send', 'reply'].map((j) => canRun('ON', j as never))).toEqual([true, true, true]);
  });
  it('en pausa: no envía, pero sigue buscando y contestando', () => {
    expect(canRun('PAUSED', 'send')).toBe(false);
    expect(canRun('PAUSED', 'discover')).toBe(true);
    expect(canRun('PAUSED', 'reply')).toBe(true);
  });
  it('apagado: nada', () => {
    expect(['discover', 'send', 'reply'].map((j) => canRun('OFF', j as never))).toEqual([false, false, false]);
  });
});

describe('parseSettings', () => {
  const ok = { countries: ['MX', 'CO'], monthlyBudgetUsd: 100, dailyCapMax: 150, trialActivationEnabled: true };

  it('acepta ajustes válidos', () => {
    expect(parseSettings(ok)).toEqual({ ok: true, value: ok });
  });
  it('España nunca, aunque la pidan', () => {
    expect(PROSPECTING_COUNTRY_OPTIONS).not.toContain('ES');
    expect(parseSettings({ ...ok, countries: ['ES', 'MX'] })).toMatchObject({ ok: false });
  });
  it('rechaza topes fuera de rango', () => {
    expect(parseSettings({ ...ok, dailyCapMax: 500 })).toMatchObject({ ok: false });
    expect(parseSettings({ ...ok, dailyCapMax: 0 })).toMatchObject({ ok: false });
    expect(parseSettings({ ...ok, monthlyBudgetUsd: -1 })).toMatchObject({ ok: false });
    expect(parseSettings({ ...ok, monthlyBudgetUsd: 5000 })).toMatchObject({ ok: false });
  });
  it('rechaza tipos incorrectos', () => {
    expect(parseSettings({ ...ok, trialActivationEnabled: 'sí' })).toMatchObject({ ok: false });
    expect(parseSettings(null)).toMatchObject({ ok: false });
  });
});

describe('parseAdminAction', () => {
  it('cambio de modo con motivo opcional', () => {
    expect(parseAdminAction({ action: 'setMode', mode: 'PAUSED', reason: 'revisar copy' })).toEqual({
      ok: true, value: { action: 'setMode', mode: 'PAUSED', reason: 'revisar copy' },
    });
    expect(parseAdminAction({ action: 'setMode', mode: 'TURBO' })).toMatchObject({ ok: false });
  });
  it('acciones sobre clínicas exigen un id válido', () => {
    expect(parseAdminAction({ action: 'suppressClinic', clinicId: 'cmuc3wrhf0000y7vdnu0aay65' })).toMatchObject({ ok: true });
    expect(parseAdminAction({ action: 'requeueClinic', clinicId: '../x' })).toMatchObject({ ok: false });
  });
  it('baja manual de un dominio o email, normalizada', () => {
    expect(parseAdminAction({ action: 'addSuppression', kind: 'EMAIL_DOMAIN', value: ' Clinica.MX ' })).toEqual({
      ok: true, value: { action: 'addSuppression', kind: 'EMAIL_DOMAIN', value: 'clinica.mx' },
    });
    expect(parseAdminAction({ action: 'addSuppression', kind: 'EMAIL', value: 'no-es-email' })).toMatchObject({ ok: false });
  });
  it('acción desconocida', () => {
    expect(parseAdminAction({ action: 'dropTable' })).toMatchObject({ ok: false });
  });
});
