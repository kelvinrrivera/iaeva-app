/**
 * Invitaciones de equipo: lo que comparten el servidor y el navegador.
 *
 * Sin imports de servidor (Prisma, crypto, env): este fichero lo usa también la pantalla
 * de Equipo para montar el mensaje de WhatsApp que envía el propio administrador.
 */

export const INVITATION_TTL_HOURS = 72;

export const INVITATION_CHANNELS = ['link', 'whatsapp_manual', 'whatsapp_auto', 'email'] as const;
export type InvitationChannel = (typeof INVITATION_CHANNELS)[number];

export const INVITABLE_ROLES = ['PROFESSIONAL', 'RECEPTIONIST', 'TEAM_LEADER', 'ORG_ADMIN'] as const;
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

/**
 * Roles que admite el plan. En Consulta atiende una sola persona, que es la titular: el único
 * acceso que se añade es el de recepción (o secretaría), sin límite de personas.
 */
export function planAllowsRole(plan: string | null | undefined, role: string): boolean {
  return (plan ?? 'SOLO') !== 'SOLO' || role === 'RECEPTIONIST';
}

export const PLAN_ROLE_ERROR = 'El plan Consulta es para un solo profesional y su recepción. Para sumar a más gente, pasa al plan Clínica.';

export type InvitationStatus = 'pending' | 'expired' | 'accepted' | 'revoked';

export interface ChannelState {
  available: boolean;
  /** Por qué no está disponible, en palabras para la clínica. */
  reason?: string;
}

export type ChannelAvailability = Record<InvitationChannel, ChannelState>;

export function roleLabel(role: string): string {
  switch (role) {
    case 'ORG_ADMIN':
      return 'Administrador';
    case 'TEAM_LEADER':
      return 'Líder de equipo';
    case 'RECEPTIONIST':
      return 'Recepción';
    default:
      return 'Profesional';
  }
}

export function invitationPath(code: string): string {
  return `/invitacion/${encodeURIComponent(code)}`;
}

export function invitationUrl(appUrl: string, code: string): string {
  return `${appUrl.replace(/\/+$/, '')}${invitationPath(code)}`;
}

export function invitationStatus(
  inv: { isUsed: boolean; revokedAt?: Date | string | null; expiresAt?: Date | string | null },
  now: Date = new Date(),
): InvitationStatus {
  if (inv.isUsed) return 'accepted';
  if (inv.revokedAt) return 'revoked';
  if (!inv.expiresAt || new Date(inv.expiresAt).getTime() <= now.getTime()) return 'expired';
  return 'pending';
}

/** Texto que el administrador manda por su WhatsApp o copia: tuteo y sin «hueco». */
export function invitationMessage(p: { name?: string | null; shopName: string; role: string; url: string }): string {
  const saludo = p.name?.trim() ? `Hola, ${p.name.trim().split(/\s+/)[0]}.` : 'Hola.';
  return (
    `${saludo} Te invito a unirte al equipo de ${p.shopName} en IAEVA ${p.role === 'RECEPTIONIST' ? 'en recepción' : `como ${roleLabel(p.role).toLowerCase()}`}. ` +
    `Abre este enlace para crear tu acceso: ${p.url} ` +
    `El enlace caduca en ${INVITATION_TTL_HOURS} horas.`
  );
}

/** Enlace de WhatsApp que abre el chat con el mensaje ya escrito. Sin número, elige el contacto. */
export function whatsappClickToChatUrl(phone: string | null | undefined, text: string): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  const base = digits ? `https://wa.me/${digits}` : 'https://wa.me/';
  return `${base}?text=${encodeURIComponent(text)}`;
}

/** Invitación tal como la devuelve la API a la pantalla de Equipo. */
export interface TeamInvitationView {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  role: string;
  status: InvitationStatus;
  expiresAt: string | null;
  lastChannel: InvitationChannel | null;
  lastSentAt: string | null;
  createdAt: string;
  url: string;
  channels: ChannelAvailability;
}
