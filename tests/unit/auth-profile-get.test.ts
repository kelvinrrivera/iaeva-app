/**
 * E2E-M1 — La bandeja pide `GET /api/auth/profile` para saber su clínica y su usuario;
 * la ruta solo tenía POST (405) y la bandeja se quedaba sin tiempo real.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/auth-utils', () => ({
  getProfileWithMembership: async () => ({ id: 'u1', email: 'a@ejemplo.test', name: 'Ana', memberships: [{ shopId: 's1', role: 'ORG_ADMIN', shop: { name: 'Clínica' } }] }),
}));

describe('GET /api/auth/profile', () => {
  it('devuelve el id y las membresías activas (sin datos de la clínica completos)', async () => {
    const mod: any = await import('@/app/api/auth/profile/route');
    expect(typeof mod.GET).toBe('function');
    const res = await mod.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ id: 'u1', memberships: [{ shopId: 's1', role: 'ORG_ADMIN' }] });
  });
});
