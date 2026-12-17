/**
 * E2E-M9 — El responsable de equipo recibía 401 en la lista de Equipo, que el menú sí le
 * ofrece. Y la lista usaba `memberships[0]` en lugar de la clínica resuelta.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { auth, rolesSeen, membership } = vi.hoisted(() => ({
  auth: { user: { id: 'u1', shopId: 'shop-A', role: 'TEAM_LEADER' } as any },
  rolesSeen: [] as string[][],
  membership: { findMany: vi.fn() },
}));
vi.mock('@/lib/auth-middleware', () => ({
  withAuthAndRole: async (handler: (u: any) => Promise<Response>, _req: unknown, roles: string[]) => {
    rolesSeen.push(roles);
    if (!roles.includes(auth.user.role)) return new Response('{}', { status: 403 });
    return handler(auth.user);
  },
  withAuth: async (handler: (u: any) => Promise<Response>) => handler(auth.user),
}));
vi.mock('@/lib/auth-utils', () => ({ getProfileWithMembership: async () => ({ memberships: [{ shopId: 'shop-OTRA', role: 'ORG_ADMIN' }] }) }));
vi.mock('@/lib/database', () => ({ db: { membership } }));

import { GET } from '@/app/api/team/members/route';

describe('GET /api/team/members', () => {
  beforeEach(() => { membership.findMany.mockReset().mockResolvedValue([]); rolesSeen.length = 0; });

  it('el responsable de equipo puede ver la lista de su clínica', async () => {
    const r = await GET(new Request('http://x/api/team/members'));
    expect(r.status).toBe(200);
    expect(membership.findMany.mock.calls[0][0].where).toMatchObject({ shopId: 'shop-A' });
  });

  it('un profesional no ve la lista', async () => {
    auth.user = { id: 'u2', shopId: 'shop-A', role: 'PROFESSIONAL' };
    const r = await GET(new Request('http://x/api/team/members'));
    expect(r.status).toBe(403);
    expect(membership.findMany).not.toHaveBeenCalled();
    auth.user = { id: 'u1', shopId: 'shop-A', role: 'TEAM_LEADER' };
  });
});
