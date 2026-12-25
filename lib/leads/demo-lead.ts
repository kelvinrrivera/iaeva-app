/**
 * Leads de la demo guiada de IAEVA: qué se pregunta, cómo se valida y cuándo un lead pide
 * atención. Sin base de datos ni dependencias de servidor: lo usan la reserva, el asistente
 * y el panel /admin/leads.
 */
import { isSupportedCountry } from 'libphonenumber-js/max';

export const LEAD_STAGES = ['CONTACT', 'BOOKED', 'DONE', 'TRIAL', 'WON', 'LOST'] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export const STAGE_LABEL: Record<LeadStage, string> = {
  CONTACT: 'Por contactar',
  BOOKED: 'Demo reservada',
  DONE: 'Demo hecha',
  TRIAL: 'En prueba',
  WON: 'Cliente',
  LOST: 'Perdido',
};

export const isLeadStage = (v: unknown): v is LeadStage => LEAD_STAGES.includes(v as LeadStage);

/** Etapa tras reservar una demo. Quien ya está probando o paga no retrocede. */
export const stageAfterBooking = (current: string | null): LeadStage =>
  current === 'TRIAL' || current === 'WON' ? current : 'BOOKED';

export interface ClinicDetails {
  clinicName: string;
  locations: number;
  website: string | null;
  /** Dijo expresamente que no tiene web. */
  noWebsite: boolean;
  currentSystem: string;
  /** ISO 3166-1 alfa-2. */
  country: string;
}

export type DetailsError = { field: string; message: string };

export const MAX_LOCATIONS = 1000;

/** Dirección web completa, o `null` si no lo es. Solo http(s), con dominio de verdad. */
export function normalizeWebsite(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > 300 || /\s/.test(text)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (url.username || url.password || !/^(?:[^.]+\.)+[a-z][a-z0-9-]+$/i.test(url.hostname)) return null;
    return url.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

const text = (v: unknown, min: number, max: number): string | null => {
  const t = typeof v === 'string' ? v.trim() : '';
  return t.length >= min && t.length <= max ? t : null;
};

export function parseLocations(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= MAX_LOCATIONS ? n : null;
}

export function parseCountry(v: unknown): string | null {
  const c = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return isSupportedCountry(c) ? c : null;
}

/**
 * Datos obligatorios de la clínica al reservar una demo. Devuelve el primer error con su
 * campo. `phoneCountry` es el país del prefijo del teléfono: vale si no se escribe otro.
 */
export function parseClinicDetails(b: Record<string, unknown>, phoneCountry: string | null): ClinicDetails | DetailsError {
  const clinicName = text(b.clinicName, 2, 160);
  if (!clinicName) return { field: 'clinicName', message: 'Escribe el nombre de la clínica o del grupo.' };

  const locations = parseLocations(b.clinicLocations);
  if (!locations) return { field: 'clinicLocations', message: 'Escribe cuántas sucursales tienes. Si es una sola, pon 1.' };

  const noWebsite = b.clinicNoWebsite === true;
  const website = noWebsite ? null : normalizeWebsite(b.clinicWebsite);
  if (!noWebsite && !website) {
    return { field: 'clinicWebsite', message: 'Escribe la web de la clínica, por ejemplo clinicasol.com. Si no tienes, marca la casilla.' };
  }

  const currentSystem = text(b.clinicSystem, 2, 160);
  if (!currentSystem) return { field: 'clinicSystem', message: 'Escribe qué sistema usas hoy, aunque sea Excel o papel.' };

  const given = b.clinicCountry === undefined || b.clinicCountry === null || b.clinicCountry === '' ? phoneCountry : b.clinicCountry;
  const country = parseCountry(given);
  if (!country) return { field: 'clinicCountry', message: 'Elige el país de la clínica.' };

  return { clinicName, locations, website, noWebsite, currentSystem, country };
}

export interface LeadData {
  clinicName: string | null;
  locations: number | null;
  website: string | null;
  noWebsite: boolean;
  currentSystem: string | null;
  country: string | null;
}

export function missingLeadData(l: LeadData): string[] {
  return [
    l.clinicName ? '' : 'nombre de la clínica',
    l.locations ? '' : 'número de sedes',
    l.website || l.noWebsite ? '' : 'web',
    l.currentSystem ? '' : 'sistema de gestión',
    l.country ? '' : 'país',
  ].filter(Boolean);
}

export type Attention = 'overdue' | 'today' | 'demo_cancelled' | 'demo_past' | 'no_next_step';

export const ATTENTION_LABEL: Record<Attention, string> = {
  overdue: 'Seguimiento atrasado',
  today: 'Seguimiento para hoy',
  demo_cancelled: 'Canceló la demo',
  demo_past: 'La demo ya pasó: apunta cómo fue',
  no_next_step: 'Sin próximo paso',
};

/** «Hoy» es el de quien lleva las demos: hora de Madrid, la misma que París. */
export const LEADS_TIME_ZONE = 'Europe/Madrid';
export const todayInLeads = (now: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: LEADS_TIME_ZONE }).format(now);

/** Qué pide un lead abierto ahora mismo, o `null`. Los clientes y los perdidos no piden nada. */
export function leadAttention(
  lead: { stage: string; nextStepAt: Date | null; appointment: { status: string; endTime: Date } | null },
  now: Date,
): Attention | null {
  if (lead.stage === 'WON' || lead.stage === 'LOST') return null;

  if (lead.nextStepAt) {
    // Guardado como día (medianoche UTC): se comparan días, no instantes.
    const day = lead.nextStepAt.toISOString().slice(0, 10);
    const today = todayInLeads(now);
    if (day < today) return 'overdue';
    if (day === today) return 'today';
  }
  if (lead.stage === 'BOOKED' && lead.appointment) {
    if (lead.appointment.status === 'CANCELLED') return lead.nextStepAt ? null : 'demo_cancelled';
    return lead.appointment.endTime <= now ? 'demo_past' : null;
  }
  return lead.nextStepAt ? null : 'no_next_step';
}

const regionNames = new Intl.DisplayNames(['es'], { type: 'region' });
export function countryName(code: string | null): string {
  if (!code) return '';
  try { return regionNames.of(code) ?? code; } catch { return code; }
}

/** «Clínica: Sol. Sedes: 3…» para las notas de la cita. */
export const clinicSummary = (d: ClinicDetails): string =>
  `Clínica: ${d.clinicName} (${countryName(d.country)}). Sucursales: ${d.locations}. Web: ${d.website ?? 'no tiene'}. Sistema actual: ${d.currentSystem}.`;
