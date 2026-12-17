/**
 * Interruptor y ajustes del motor, guardados en base (ProspectingControl) y cambiados desde
 * /admin/prospeccion. La parte pura (qué puede correr en cada modo, validación de lo que llega
 * del panel) está separada de la E/S para poder probarla.
 */

export type ProspectingMode = 'ON' | 'PAUSED' | 'OFF';
export type ProspectingJob = 'discover' | 'send' | 'reply';
export const PROSPECTING_MODES: readonly ProspectingMode[] = ['ON', 'PAUSED', 'OFF'];

/** Países que el panel deja activar. España nunca (LSSI). */
export const PROSPECTING_COUNTRY_OPTIONS = ['MX', 'CO', 'CL', 'AR', 'PE'] as const;

/**
 * - Encendido: busca clínicas, envía la secuencia y el agente contesta.
 * - En pausa: no sale ningún email de la secuencia; sigue buscando y contestando a quien escribe.
 * - Apagado: nada (las bajas y el registro de respuestas se atienden siempre, fuera de esto).
 */
export function canRun(mode: ProspectingMode, job: ProspectingJob): boolean {
  if (mode === 'ON') return true;
  if (mode === 'PAUSED') return job !== 'send';
  return false;
}

export type ProspectingSettings = {
  countries: string[];
  monthlyBudgetUsd: number;
  dailyCapMax: number;
  trialActivationEnabled: boolean;
};

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const isInt = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;

export function parseSettings(input: unknown): Parsed<ProspectingSettings> {
  if (!input || typeof input !== 'object') return { ok: false, error: 'ajustes vacíos' };
  const s = input as Record<string, unknown>;
  if (!Array.isArray(s.countries) || !s.countries.every((c) => (PROSPECTING_COUNTRY_OPTIONS as readonly string[]).includes(c as string))) {
    return { ok: false, error: `países permitidos: ${PROSPECTING_COUNTRY_OPTIONS.join(', ')}` };
  }
  if (!isInt(s.monthlyBudgetUsd, 0, 1000)) return { ok: false, error: 'el tope mensual va de 0 a 1000 USD' };
  if (!isInt(s.dailyCapMax, 1, 150)) return { ok: false, error: 'el tope diario va de 1 a 150 emails' };
  if (typeof s.trialActivationEnabled !== 'boolean') return { ok: false, error: 'interruptor de activación inválido' };
  return {
    ok: true,
    value: {
      countries: [...new Set(s.countries as string[])],
      monthlyBudgetUsd: s.monthlyBudgetUsd,
      dailyCapMax: s.dailyCapMax,
      trialActivationEnabled: s.trialActivationEnabled,
    },
  };
}

export type AdminAction =
  | { action: 'setMode'; mode: ProspectingMode; reason?: string }
  | { action: 'updateSettings'; settings: ProspectingSettings }
  | { action: 'suppressClinic'; clinicId: string }
  | { action: 'requeueClinic'; clinicId: string }
  | { action: 'addSuppression'; kind: 'EMAIL' | 'EMAIL_DOMAIN' | 'WEB_DOMAIN'; value: string }
  | { action: 'removeSuppression'; id: string }
  | { action: 'discoverNow' }
  | { action: 'preview' };

const CUID = /^c[a-z0-9]{24}$/;
const DOMAIN = /^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/;
const EMAIL = /^[^\s@]{1,64}@([a-z0-9-]+\.)+[a-z]{2,}$/;

export function parseAdminAction(input: unknown): Parsed<AdminAction> {
  if (!input || typeof input !== 'object') return { ok: false, error: 'petición vacía' };
  const b = input as Record<string, unknown>;
  switch (b.action) {
    case 'setMode': {
      if (!PROSPECTING_MODES.includes(b.mode as ProspectingMode)) return { ok: false, error: 'modo inválido' };
      const reason = typeof b.reason === 'string' && b.reason.trim() ? b.reason.trim().slice(0, 300) : undefined;
      return { ok: true, value: { action: 'setMode', mode: b.mode as ProspectingMode, ...(reason ? { reason } : {}) } };
    }
    case 'updateSettings': {
      const s = parseSettings(b.settings);
      return s.ok ? { ok: true, value: { action: 'updateSettings', settings: s.value } } : s;
    }
    case 'suppressClinic':
    case 'requeueClinic':
      if (typeof b.clinicId !== 'string' || !CUID.test(b.clinicId)) return { ok: false, error: 'clínica inválida' };
      return { ok: true, value: { action: b.action, clinicId: b.clinicId } };
    case 'addSuppression': {
      const kind = b.kind;
      const value = typeof b.value === 'string' ? b.value.trim().toLowerCase().replace(/^www\./, '') : '';
      if (kind === 'EMAIL' && EMAIL.test(value)) return { ok: true, value: { action: 'addSuppression', kind, value } };
      if ((kind === 'EMAIL_DOMAIN' || kind === 'WEB_DOMAIN') && DOMAIN.test(value)) {
        return { ok: true, value: { action: 'addSuppression', kind, value } };
      }
      return { ok: false, error: 'baja inválida' };
    }
    case 'removeSuppression':
      if (typeof b.id !== 'string' || !CUID.test(b.id)) return { ok: false, error: 'baja inválida' };
      return { ok: true, value: { action: 'removeSuppression', id: b.id } };
    case 'discoverNow':
    case 'preview':
      return { ok: true, value: { action: b.action } };
    default:
      return { ok: false, error: 'acción desconocida' };
  }
}
