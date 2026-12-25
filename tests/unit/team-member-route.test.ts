/**
 * E2E-C2 — PATCH/DELETE /api/team/members/[id] no filtraban por clínica ni por rol:
 * el admin de la clínica B borró una membresía de la clínica A.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { auth, rolesSeen, membership } = vi.hoisted(() => ({
  auth: { user: { id: 'u-b', shopId: 'shop-B', role: 'ORG_ADMIN' } as any },
  rolesSeen: [] as string[][],
  membership: { findFirst: vi.fn(), update: vi.fn(), delete: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock('@/lib/auth-middleware', () => ({
  withAuthAndRole: async (handler: (u: any) => Promise<Response>, _req: unknown, roles: string[]) => {
    rolesSeen.push(roles);
    if (!roles.includes(auth.user.role)) return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
    return handler(auth.user);
  },
  withAuth: async (handler: (u: any) => Promise<Response>) => handler(auth.user),
}));

vi.mock('@/lib/database', () => ({ db: { membership, shop: { findUnique: async () => ({ plan: 'TEAM' }) } } }));

import { PATCH, DELETE } from '@/app/api/team/members/[id]/route';

const req = (body?: unknown) => new Request('http://x/api/team/members/m-A', { method: 'PATCH', body: body ? JSON.stringify(body) : undefined });
const params = { params: Promise.resolve({ id: 'm-A' }) };

describe('team/members/[id] — solo la propia clínica y solo el dueño', () => {
  beforeEach(() => {
    Object.values(membership).forEach((f) => f.mockReset());
    rolesSeen.length = 0;
    auth.user = { id: 'u-b', shopId: 'shop-B', role: 'ORG_ADMIN' };
  });

  it('PATCH sobre una membresía de otra clínica responde 404 y no escribe', async () => {
    membership.findFirst.mockResolvedValue(null);
    const r = await PATCH(req({ role: 'ORG_ADMIN' }), params);
    expect(r.status).toBe(404);
    expect(membership.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'm-A', shopId: 'shop-B' });
    expect(membership.update).not.toHaveBeenCalled();
    expect(membership.updateMany).not.toHaveBeenCalled();
  });

  it('DELETE sobre una membresía de otra clínica responde 404 y no borra', async () => {
    membership.findFirst.mockResolvedValue(null);
    const r = await DELETE(new Request('http://x', { method: 'DELETE' }), params);
    expect(r.status).toBe(404);
    expect(membership.delete).not.toHaveBeenCalled();
    expect(membership.deleteMany).not.toHaveBeenCalled();
  });

  it('exige rol ORG_ADMIN', async () => {
    auth.user = { id: 'u-p', shopId: 'shop-B', role: 'PROFESSIONAL' };
    const r = await PATCH(req({ role: 'ORG_ADMIN' }), params);
    expect(r.status).toBe(403);
    expect(rolesSeen[0]).toEqual(['ORG_ADMIN']);
  });

  it('rechaza un rol que no es de personal', async () => {
    membership.findFirst.mockResolvedValue({ id: 'm-A', shopId: 'shop-B', userId: 'x' });
    const r = await PATCH(req({ role: 'SUPER_ADMIN' }), params);
    expect(r.status).toBe(400);
    expect(membership.update).not.toHaveBeenCalled();
  });

  it('dentro de la propia clínica sí actualiza', async () => {
    membership.findFirst.mockResolvedValue({ id: 'm-A', shopId: 'shop-B', userId: 'x' });
    membership.update.mockResolvedValue({ id: 'm-A', role: 'TEAM_LEADER' });
    const r = await PATCH(req({ role: 'TEAM_LEADER' }), params);
    expect(r.status).toBe(200);
    expect(membership.update.mock.calls[0][0].where).toEqual({ id: 'm-A' });
  });
});
