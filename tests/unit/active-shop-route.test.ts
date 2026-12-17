/**
 * E2E-H5 — Elegir clínica: solo se acepta una clínica donde la persona tiene membresía
 * activa de personal; la elección queda en una cookie que el servidor vuelve a validar.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getCurrentUser = vi.fn();
const listActiveMemberships = vi.fn();
vi.mock('@/lib/auth-utils', () => ({ getCurrentUser: () => getCurrentUser() }));
vi.mock('@/lib/tenancy/context', () => ({ listActiveMemberships: (...a: unknown[]) => listActiveMemberships(...a) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));

const post = async (body: unknown) => {
  const { POST } = await import('@/app/api/auth/active-shop/route');
  return POST(new Request('http://x/api/auth/active-shop', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) as any);
};

describe('POST /api/auth/active-shop', () => {
  beforeEach(() => {
    getCurrentUser.mockReset().mockResolvedValue({ id: 'u1' });
    listActiveMemberships.mockReset().mockResolvedValue([{ shopId: 'a', shopName: 'A', role: 'PROFESSIONAL' }, { shopId: 'b', shopName: 'B', role: 'TEAM_LEADER' }]);
  });

  it('sin sesión responde 401', async () => {
    getCurrentUser.mockResolvedValue(null);
    expect((await post({ shopId: 'a' })).status).toBe(401);
  });

  it('una clínica sin membresía activa responde 403 y no deja cookie', async () => {
    const res = await post({ shopId: 'ajena' });
    expect(res.status).toBe(403);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('sin shopId responde 400', async () => {
    expect((await post({})).status).toBe(400);
  });

  it('una clínica propia queda guardada en la cookie', async () => {
    const res = await post({ shopId: 'b' });
    expect(res.status).toBe(200);
    const c = res.headers.get('set-cookie') ?? '';
    expect(c).toContain('iaeva_shop=b');
    expect(c.toLowerCase()).toContain('samesite=lax');
    expect(c.toLowerCase()).toContain('path=/');
  });
});
