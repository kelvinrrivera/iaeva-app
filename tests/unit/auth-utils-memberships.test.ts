/**
 * E2E-C3 — Un administrador revocado seguía viendo el panel y podía crear invitaciones
 * (y así volver a entrar como dueño con otra cuenta). `getProfileWithMembership` cargaba
 * TODAS las membresías, revocadas incluidas, sin orden, y sus llamadores usan `[0]`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const findUnique = vi.fn();
const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n) } : undefined),
    getAll: () => [], set: () => {},
  }),
}));
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: 'u1', email: 'a@ejemplo.test' } }, error: null }) } }),
}));
vi.mock('@/lib/database', () => ({ db: { user: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));

import { getProfileWithMembership } from '@/lib/auth-utils';

describe('getProfileWithMembership — solo membresías que autorizan', () => {
  beforeEach(() => jar.clear());
  beforeEach(() => findUnique.mockReset().mockResolvedValue({ id: 'u1', email: 'a@ejemplo.test', memberships: [] }));

  it('pide solo membresías ACTIVE de personal (sin CUSTOMER) y en orden estable', async () => {
    await getProfileWithMembership();
    const args = findUnique.mock.calls[0][0];
    expect(args.include.memberships.where).toEqual({ status: 'ACTIVE', role: { not: 'CUSTOMER' } });
    expect(args.include.memberships.orderBy).toEqual({ shopId: 'asc' });
  });

  it('el respaldo por email aplica el mismo filtro', async () => {
    findUnique.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await getProfileWithMembership();
    const args = findUnique.mock.calls[1][0];
    expect(args.include.memberships.where).toEqual({ status: 'ACTIVE', role: { not: 'CUSTOMER' } });
  });
});

describe('getProfileWithMembership — clínica activa (E2E-H5) y logs (E2E-M7)', () => {
  beforeEach(() => jar.clear());

  it('pone primero la clínica elegida en la cookie', async () => {
    findUnique.mockReset().mockResolvedValue({ id: 'u1', email: 'a@ejemplo.test', memberships: [{ shopId: 'a' }, { shopId: 'b' }] });
    jar.set('iaeva_shop', 'b');
    const p = await getProfileWithMembership();
    expect(p!.memberships.map((m: any) => m.shopId)).toEqual(['b', 'a']);
  });

  it('no escribe correos en los logs', async () => {
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];
    findUnique.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await getProfileWithMembership();
    findUnique.mockReset().mockResolvedValue({ id: 'u1', email: 'a@ejemplo.test', memberships: [] });
    await getProfileWithMembership();
    const logged = spies.flatMap((s) => s.mock.calls).map((c) => JSON.stringify(c)).join(' ');
    expect(logged).not.toContain('a@ejemplo.test');
    spies.forEach((s) => s.mockRestore());
  });
});
