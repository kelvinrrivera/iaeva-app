/**
 * E2E-M3 — «Última visita» tomaba la cita más reciente de cualquier estado: una cita del
 * mes que viene aparecía como visita («hace -14 d») y una cancelada contaba como visita.
 */
import { describe, it, expect, vi } from 'vitest';

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn(async () => []) }));
vi.mock('@/lib/auth-middleware', () => ({
  withAuth: async (h: (u: any) => Promise<Response>) => h({ id: 'u', shopId: 's1', role: 'ORG_ADMIN' }),
  withAuthAndRole: async (h: (u: any) => Promise<Response>) => h({ id: 'u', shopId: 's1', role: 'ORG_ADMIN' }),
}));
vi.mock('@/lib/database', () => ({ db: {
  client: { findMany, count: async () => 0 },
  shop: { findUnique: async () => ({ shopType: 'DENTAL_CLINIC' }) },
  consentEvent: { findMany: async () => [] },
} }));

import { GET } from '@/app/api/clients/route';

describe('GET /api/clients — última visita', () => {
  it('solo cuenta citas pasadas que no se cancelaron ni se perdieron', async () => {
    const before = Date.now();
    await GET(new Request('http://x/api/clients'));
    const where = (findMany.mock.calls[0] as any)[0].include.appointments.where;
    expect(where.shopId).toBe('s1');
    expect(where.status).toEqual({ notIn: ['CANCELLED', 'NO_SHOW'] });
    expect(where.startTime.lte.getTime()).toBeGreaterThanOrEqual(before);
  });
});
