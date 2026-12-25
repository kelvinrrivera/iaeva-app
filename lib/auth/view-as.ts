/**
 * «Ver como»: un administrador ve el panel con los permisos de otro rol de su equipo.
 *
 * La vista viaja en una cookie que NO es una credencial: solo se aplica si la membresía
 * real es de administrador, y los únicos valores posibles son roles con menos permisos.
 * Manipularla nunca da más acceso. Va ligada a la persona y a la clínica para que no
 * pase a otra sesión del mismo navegador ni a otra clínica.
 *
 * Se aplica en los dos sitios donde se decide el rol (`requireAuth` y
 * `getProfileWithMembership`), así que la vista es la del servidor y no un menú recortado.
 */
import type { Role } from '@prisma/client';

export const VIEW_AS_COOKIE = 'iaeva_view_as';

export const VIEWABLE_ROLES = ['TEAM_LEADER', 'RECEPTIONIST', 'PROFESSIONAL'] as const;
export type ViewableRole = (typeof VIEWABLE_ROLES)[number];

export const isViewableRole = (v: unknown): v is ViewableRole => VIEWABLE_ROLES.includes(v as ViewableRole);

export const canViewAs = (realRole: string | null | undefined): boolean =>
  realRole === 'ORG_ADMIN' || realRole === 'SUPER_ADMIN';

/** En la vista de profesional se añade de quién es la agenda: un administrador puede no tener una. */
export const viewAsValue = (role: ViewableRole, userId: string, shopId: string, professionalId?: string | null) =>
  `${role}.${userId}.${shopId}${role === 'PROFESSIONAL' && professionalId ? `.${professionalId}` : ''}`;

/** Rol con el que se trabaja y, en la vista de profesional, qué profesional se está viendo. */
export function effectiveView<R extends Role | null>(
  realRole: R,
  who: { userId: string; shopId: string | null },
  cookie: string | undefined,
): { role: R | ViewableRole; viewProfessionalId: string | null } {
  if (cookie && who.shopId && canViewAs(realRole)) {
    for (const r of VIEWABLE_ROLES) {
      const base = viewAsValue(r, who.userId, who.shopId);
      if (cookie === base) return { role: r, viewProfessionalId: null };
      if (r === 'PROFESSIONAL' && cookie.startsWith(`${base}.`)) return { role: r, viewProfessionalId: cookie.slice(base.length + 1) };
    }
  }
  return { role: realRole, viewProfessionalId: null };
}
