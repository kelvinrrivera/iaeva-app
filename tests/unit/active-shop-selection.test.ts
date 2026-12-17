/**
 * E2E-H5 — Quien trabaja en varias clínicas no tenía forma de elegir una: el servidor
 * exige la elección (no adivina) pero nada la enviaba, y todas las APIs daban 403/404.
 * La elección viaja ahora en una cookie que el servidor siempre contrasta con una
 * membresía activa.
 *
 * E2E-M12 — Cada petición validaba la sesión con `getUser` (una llamada de red a
 * Supabase Auth). Bajo carga daba 401 intermitentes. Se usa `getClaims`, que verifica el
 * JWT en local cuando el proyecto firma con claves asimétricas.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ACTIVE_SHOP_COOKIE,
  pickRequestedShopId,
  orderByActiveShop,
  needsShopSelection,
} from '@/lib/tenancy/active-shop-server';
import { sessionUserFromClaims } from '@/lib/auth/session-user';

describe('pickRequestedShopId', () => {
  it('la cabecera explícita manda sobre la cookie', () => {
    expect(pickRequestedShopId({ header: 'h1', cookie: 'c1' })).toBe('h1');
  });
  it('sin cabecera usa la cookie', () => {
    expect(pickRequestedShopId({ header: null, cookie: 'c1' })).toBe('c1');
  });
  it('valores vacíos cuentan como sin selección', () => {
    expect(pickRequestedShopId({ header: '', cookie: '  ' })).toBeUndefined();
  });
});

describe('orderByActiveShop y needsShopSelection', () => {
  const ms = [{ shopId: 'a' }, { shopId: 'b' }, { shopId: 'c' }];
  it('pone primero la clínica activa sin perder las demás', () => {
    expect(orderByActiveShop(ms, 'b').map((m) => m.shopId)).toEqual(['b', 'a', 'c']);
  });
  it('una cookie de una clínica ajena no cambia el orden', () => {
    expect(orderByActiveShop(ms, 'zzz').map((m) => m.shopId)).toEqual(['a', 'b', 'c']);
  });
  it('con varias clínicas y sin elección válida, hay que elegir', () => {
    expect(needsShopSelection(ms, undefined)).toBe(true);
    expect(needsShopSelection(ms, 'zzz')).toBe(true);
    expect(needsShopSelection(ms, 'c')).toBe(false);
  });
  it('con una sola clínica nunca hay que elegir', () => {
    expect(needsShopSelection([{ shopId: 'a' }], undefined)).toBe(false);
  });
  it('el nombre de la cookie es estable', () => {
    expect(ACTIVE_SHOP_COOKIE).toBe('iaeva_shop');
  });
});

describe('sessionUserFromClaims', () => {
  it('extrae id, email, teléfono y nombre de los claims verificados', () => {
    expect(
      sessionUserFromClaims({ sub: 'u1', email: 'a@x.test', phone: '521', user_metadata: { name: 'Ana' } }),
    ).toEqual({ id: 'u1', email: 'a@x.test', phone: '521', name: 'Ana' });
  });
  it('sin sub no hay sesión', () => {
    expect(sessionUserFromClaims({ email: 'a@x.test' })).toBeNull();
    expect(sessionUserFromClaims(null)).toBeNull();
  });
});

// ── requireAuth: usa getClaims y la cookie ───────────────────────────────────
const getClaims = vi.fn();
const getUser = vi.fn();
const cookieJar = new Map<string, string>();
const findMany = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createRouteHandlerClient: async () => ({ auth: { getClaims, getUser } }),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (cookieJar.has(n) ? { name: n, value: cookieJar.get(n) } : undefined),
    getAll: () => [...cookieJar].map(([name, value]) => ({ name, value })),
    set: () => {},
  }),
}));
vi.mock('@/lib/db', () => ({ prisma: { membership: { findMany } } }));

describe('requireAuth', () => {
  beforeEach(() => {
    getClaims.mockReset(); getUser.mockReset(); findMany.mockReset(); cookieJar.clear();
    findMany.mockResolvedValue([
      { id: 'm1', shopId: 'a', role: 'PROFESSIONAL' },
      { id: 'm2', shopId: 'b', role: 'TEAM_LEADER' },
    ]);
  });

  it('valida la sesión con getClaims, sin llamar a getUser', async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: 'u1', email: 'a@x.test' } }, error: null });
    cookieJar.set(ACTIVE_SHOP_COOKIE, 'b');
    const { requireAuth } = await import('@/lib/auth-middleware');
    const user = await requireAuth({ headers: new Headers() } as any);
    expect(getUser).not.toHaveBeenCalled();
    expect(user.id).toBe('u1');
    expect(user.shopId).toBe('b');
    expect(user.role).toBe('TEAM_LEADER');
  });

  it('una cookie de una clínica sin membresía no da acceso', async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: 'u1' } }, error: null });
    cookieJar.set(ACTIVE_SHOP_COOKIE, 'ajena');
    const { requireAuth } = await import('@/lib/auth-middleware');
    const user = await requireAuth({ headers: new Headers() } as any);
    expect(user.shopId).toBeNull();
  });

  it('sin claims válidos responde Unauthorized', async () => {
    getClaims.mockResolvedValue({ data: null, error: new Error('jwt expired') });
    const { requireAuth } = await import('@/lib/auth-middleware');
    await expect(requireAuth({ headers: new Headers() } as any)).rejects.toThrow('Unauthorized');
  });
});
