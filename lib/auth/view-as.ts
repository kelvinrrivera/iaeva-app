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

export const VIEWABLE_ROLES = ['TEAM_LEADER', 'PROFESSIONAL'] as const;
export type ViewableRole = (typeof VIEWABLE_ROLES)[number];

export const isViewableRole = (v: unknown): v is ViewableRole => VIEWABLE_ROLES.includes(v as ViewableRole);

export const canViewAs = (realRole: string | null | undefined): boolean =>
  realRole === 'ORG_ADMIN' || realRole === 'SUPER_ADMIN';

export const viewAsValue = (role: ViewableRole, userId: string, shopId: string) => `${role}.${userId}.${shopId}`;

/** Rol con el que se trabaja: el real, salvo que un administrador esté usando una vista. */
export function effectiveRole<R extends Role | null>(
  realRole: R,
  who: { userId: string; shopId: string | null },
  cookie: string | undefined,
): R | ViewableRole {
  if (!cookie || !who.shopId || !canViewAs(realRole)) return realRole;
  return VIEWABLE_ROLES.find((r) => cookie === viewAsValue(r, who.userId, who.shopId!)) ?? realRole;
}
