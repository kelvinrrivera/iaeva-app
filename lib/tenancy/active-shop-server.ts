/**
 * Clínica activa en el servidor (E2E-H5).
 *
 * Quien trabaja en varias clínicas elige una; la elección viaja en una cookie para que la
 * lleven solas todas las peticiones del panel (páginas de servidor y `fetch` del mismo
 * origen). No es una credencial: el servidor la contrasta siempre con una membresía
 * activa (`resolveTenant`). Una cookie con una clínica ajena solo provoca un rechazo.
 */

export const ACTIVE_SHOP_COOKIE = 'iaeva_shop';

/** Un año: la elección es una preferencia, no una sesión. */
export const ACTIVE_SHOP_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

const clean = (v: string | null | undefined) => {
  const t = v?.trim();
  return t ? t : undefined;
};

/** La cabecera explícita (`x-iaeva-shop-id`) manda; si no, la cookie. */
export function pickRequestedShopId(src: { header?: string | null; cookie?: string | null }): string | undefined {
  return clean(src.header) ?? clean(src.cookie);
}

/** Pone primero la membresía de la clínica activa. Los llamadores usan `memberships[0]`. */
export function orderByActiveShop<T extends { shopId: string }>(memberships: T[], activeShopId: string | undefined): T[] {
  if (!activeShopId) return memberships;
  const i = memberships.findIndex((m) => m.shopId === activeShopId);
  if (i <= 0) return memberships;
  return [memberships[i], ...memberships.slice(0, i), ...memberships.slice(i + 1)];
}

/** Con varias clínicas y sin una elección válida, hay que elegir antes de entrar. */
export function needsShopSelection(memberships: { shopId: string }[], activeShopId: string | undefined): boolean {
  if (memberships.length <= 1) return false;
  return !memberships.some((m) => m.shopId === activeShopId);
}
