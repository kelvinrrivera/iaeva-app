/**
 * Clínica activa en el navegador (T04-c).
 *
 * Desde T04-b el servidor **no adivina** el tenant: si la persona tiene varias membresías
 * activas y la petición no indica cuál, `requireAuth` devuelve `shopId: null` y la
 * operación se rechaza. Antes se elegía una al azar (DEF-004), lo que permitía operar
 * sobre la clínica equivocada.
 *
 * Este módulo guarda la elección y la adjunta a las llamadas a la API propia.
 *
 * Qué NO es: una credencial. La cabecera solo dice «quiero operar sobre esta clínica»; el
 * servidor comprueba siempre que exista una membresía **activa** en ella. Manipularla no
 * concede acceso, solo provoca un rechazo.
 */

/** Clave de `localStorage`. Lleva prefijo de producto para no colisionar en el mismo origen. */
export const ACTIVE_SHOP_STORAGE_KEY = 'iaeva.activeShopId';

/** Cabecera que lee `lib/auth-middleware.ts`. */
export const ACTIVE_SHOP_HEADER = 'x-iaeva-shop-id';

/**
 * Lee la clínica activa.
 *
 * `localStorage` puede lanzar en modo privado o con el almacenamiento bloqueado, así que
 * el fallo se trata como «no hay selección» en lugar de romper la página.
 */
export function getActiveShopId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_SHOP_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Guarda la clínica activa. Silencioso si el almacenamiento no está disponible. */
export function setActiveShopId(shopId: string): void {
  try {
    localStorage.setItem(ACTIVE_SHOP_STORAGE_KEY, shopId);
  } catch {
    // Sin persistencia, la elección dura lo que la página. Preferible a un error.
  }
}

/** Borra la selección. Debe llamarse al cerrar sesión o cambiar de cuenta. */
export function clearActiveShopId(): void {
  try {
    localStorage.removeItem(ACTIVE_SHOP_STORAGE_KEY);
  } catch {
    // Nada que hacer.
  }
}

/** ¿La URL apunta a la propia API y no a un tercero? */
function isSameOriginApi(input: RequestInfo | URL): boolean {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

  // Rutas relativas: siempre este origen.
  if (url.startsWith('/')) return true;

  try {
    return new URL(url, window.location.origin).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * `fetch` que adjunta la clínica activa a las llamadas a la API propia.
 *
 * La cabecera **no** se envía a dominios externos: el identificador de clínica es un dato
 * del negocio y no tiene por qué salir hacia un tercero solo porque el código reutilice
 * este helper.
 */
export function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const shopId = getActiveShopId();

  if (!shopId || !isSameOriginApi(input)) {
    return fetch(input, init);
  }

  const headers = new Headers(init.headers);
  headers.set(ACTIVE_SHOP_HEADER, shopId);

  return fetch(input, { ...init, headers });
}
