/**
 * E2E-C3 — Un administrador revocado seguía viendo el panel y podía crear invitaciones
 * (y así volver a entrar como dueño con otra cuenta). `getProfileWithMembership` cargaba
 * TODAS las membresías, revocadas incluidas, sin orden, y sus llamadores usan `[0]`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const findUnique = vi.fn();
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'a@ejemplo.test' } } }) } }),
}));
vi.mock('@/lib/database', () => ({ db: { user: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));

import { getProfileWithMembership } from '@/lib/auth-utils';

describe('getProfileWithMembership — solo membresías que autorizan', () => {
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
