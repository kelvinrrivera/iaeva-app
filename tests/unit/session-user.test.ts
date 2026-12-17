/**
 * verifiedSessionUser: un fallo de red reintentable de Supabase Auth no debe convertir
 * una sesión válida en un 401 (en local se vio 1 de cada 200 peticiones).
 */
import { describe, it, expect, vi } from 'vitest';
import { verifiedSessionUser } from '@/lib/auth/session-user';

const claims = { sub: 'u1', email: 'a@b.c', user_metadata: { name: 'Ana' } };
const client = (...results: unknown[]) => {
  const getClaims = vi.fn();
  for (const r of results) getClaims.mockResolvedValueOnce(r);
  return { auth: { getClaims } };
};

describe('verifiedSessionUser', () => {
  it('devuelve el usuario con claims válidos', async () => {
    const c = client({ data: { claims }, error: null });
    expect(await verifiedSessionUser(c)).toMatchObject({ id: 'u1', email: 'a@b.c', name: 'Ana' });
  });

  it('reintenta una vez ante un error reintentable', async () => {
    const c = client(
      { data: null, error: { name: 'AuthRetryableFetchError', status: 504 } },
      { data: { claims }, error: null },
    );
    expect(await verifiedSessionUser(c)).toMatchObject({ id: 'u1' });
    expect(c.auth.getClaims).toHaveBeenCalledTimes(2);
  });

  it('no reintenta un token inválido', async () => {
    const c = client({ data: null, error: { name: 'AuthInvalidJwtError', status: 401 } });
    expect(await verifiedSessionUser(c)).toBeNull();
    expect(c.auth.getClaims).toHaveBeenCalledTimes(1);
  });

  it('si el reintento también falla, no hay sesión', async () => {
    const e = { data: null, error: { name: 'AuthRetryableFetchError', status: 504 } };
    const c = client(e, e);
    expect(await verifiedSessionUser(c)).toBeNull();
    expect(c.auth.getClaims).toHaveBeenCalledTimes(2);
  });
});
