/**
 * Reglas puras del motor de prospección (D-18). Sin E/S: todo lo que decide quién recibe un
 * email, cuántos se envían y cuándo se para vive aquí, con sus tests.
 */

/** Buzones genéricos que una clínica publica. Nunca emails de personas. */
export const GENERIC_LOCAL_PARTS: ReadonlySet<string> = new Set([
  'info', 'contacto', 'contact', 'citas', 'cita', 'turnos', 'recepcion', 'recepción',
  'administracion', 'hola', 'consultas', 'reservas', 'agenda',
]);

export function isGenericBusinessEmail(email: string): boolean {
  const m = /^([^@\s]+)@([^@\s]+\.[^@\s]+)$/.exec(email.trim().toLowerCase());
  return !!m && GENERIC_LOCAL_PARTS.has(m[1]);
}

/** España nunca recibe email en frío (LSSI art. 21), aunque se active por error. */
export function isColdEmailCountry(country: string, enabled: readonly string[]): boolean {
  const c = country.toUpperCase();
  return c !== 'ES' && enabled.map((e) => e.toUpperCase()).includes(c);
}

export const MIN_SCORE = 30;

export function scoreClinic(c: {
  hasWhatsappLink: boolean;
  hasOnlineBooking: boolean;
  reviewCount: number | null;
  rating: number | null;
  painSignals: number;
}): number {
  let score = 0;
  if (c.hasWhatsappLink && !c.hasOnlineBooking) score += 30;
  const reviews = c.reviewCount ?? 0;
  if (reviews >= 50) score += 20;
  if (reviews >= 150) score += 10;
  score += Math.min(30, Math.max(0, c.painSignals) * 10);
  if (c.rating !== null && c.rating < 3) score -= 20;
  return score;
}

export type SuppressionSets = {
  emails: Set<string>;
  emailDomains: Set<string>;
  webDomains: Set<string>;
};

export function isSuppressed(c: { email?: string | null; webDomain?: string | null }, s: SuppressionSets): boolean {
  const email = c.email?.toLowerCase();
  if (email) {
    if (s.emails.has(email)) return true;
    const domain = email.split('@')[1];
    if (domain && (s.emailDomains.has(domain) || s.webDomains.has(domain))) return true;
  }
  const web = c.webDomain?.toLowerCase();
  return !!web && (s.webDomains.has(web) || s.emailDomains.has(web));
}

/** Calentamiento del dominio: 20 el primer día, +5 al día, máximo 150. */
export function dailySendCap(daysSinceStart: number): number {
  return Math.min(150, 20 + 5 * Math.max(0, Math.floor(daysSinceStart)));
}

const MIN_SENT_TO_EVALUATE = 50;

export function shouldAutoPause(last24h: { sent: number; bounced: number; complained: number }): {
  pause: boolean;
  reason?: 'bounces' | 'complaints';
} {
  if (last24h.sent < MIN_SENT_TO_EVALUATE) return { pause: false };
  if (last24h.complained / last24h.sent > 0.001) return { pause: true, reason: 'complaints' };
  if (last24h.bounced / last24h.sent > 0.03) return { pause: true, reason: 'bounces' };
  return { pause: false };
}

export const SEQUENCE_DAYS = [0, 3, 10] as const;

/** Cuándo toca el siguiente email tras enviar el paso `step` (1-based) en `from`. */
export function nextSendAt(step: number, from: Date): Date | null {
  if (step < 1 || step >= SEQUENCE_DAYS.length) return null;
  const gapDays = SEQUENCE_DAYS[step] - SEQUENCE_DAYS[step - 1];
  return new Date(from.getTime() + gapDays * 24 * 60 * 60 * 1000);
}

export function budgetExhausted(spentUsd: number, capUsd: number): boolean {
  return spentUsd >= capUsd;
}

/** Dominios de correo gratuito: no identifican a una clínica (miles comparten gmail.com). */
const FREE_MAIL = /^(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|aol|proton(mail)?|msn|yandex)\./i;

export function isFreeMailDomain(domain: string): boolean {
  return FREE_MAIL.test(domain);
}

/** Buzón al que se escribe: el dominio si es propio (una cadena = un buzón), el email si es gratuito. */
export function inboxKey(email: string): string {
  const e = email.toLowerCase();
  const domain = e.split('@')[1] ?? '';
  return isFreeMailDomain(domain) ? e : domain;
}

/** ¿El email es del dominio de la web (o de un subdominio)? */
export function isOwnDomainEmail(email: string, webDomain: string): boolean {
  const d = (email.split('@')[1] ?? '').toLowerCase();
  const w = webDomain.toLowerCase();
  return d === w || d.endsWith(`.${w}`) || w.endsWith(`.${d}`);
}
