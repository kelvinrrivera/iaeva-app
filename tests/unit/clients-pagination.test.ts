/**
 * E2E-M2 — La lista de pacientes se cortaba en 50 (la API pagina y la pantalla pedía una
 * sola página): los contadores por segmento y la exportación salían mal.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { findMany, count } = vi.hoisted(() => ({ findMany: vi.fn(), count: vi.fn() }));
vi.mock('@/lib/auth-middleware', () => ({
  withAuth: async (h: (u: any) => Promise<Response>) => h({ id: 'u', shopId: 's1', role: 'ORG_ADMIN' }),
  withAuthAndRole: async (h: (u: any) => Promise<Response>) => h({ id: 'u', shopId: 's1', role: 'ORG_ADMIN' }),
}));
vi.mock('@/lib/database', () => ({ db: {
  client: { findMany, count },
  shop: { findUnique: async () => ({ shopType: 'DENTAL_CLINIC' }) },
  consentEvent: { findMany: async () => [] },
} }));

import { GET } from '@/app/api/clients/route';
import { fetchAllClients } from '@/lib/clients/fetch-all';

describe('GET /api/clients — paginación', () => {
  beforeEach(() => { findMany.mockReset().mockResolvedValue([]); count.mockReset().mockResolvedValue(1234); });

  it('acepta páginas de hasta 500 y devuelve el total', async () => {
    const res = await GET(new Request('http://x/api/clients?limit=500&page=2'));
    expect(res.status).toBe(200);
    const args = findMany.mock.calls[0][0];
    expect(args.take).toBe(500);
    expect(args.skip).toBe(500);
    const body = await res.json();
    expect(body.total).toBe(1234);
    expect(count.mock.calls[0][0].where.shopId).toBe('s1');
  });

  it('el orden es estable entre páginas (desempate por id)', async () => {
    await GET(new Request('http://x/api/clients?limit=500'));
    expect(findMany.mock.calls[0][0].orderBy).toEqual([{ name: 'asc' }, { id: 'asc' }]);
  });
});

describe('GET /api/clients — orden por última visita', () => {
  it('lastVisit no es una columna: ordena por nombre en lugar de fallar', async () => {
    findMany.mockReset().mockResolvedValue([]); count.mockReset().mockResolvedValue(0);
    const res = await GET(new Request('http://x/api/clients?sortBy=lastVisit'));
    expect(res.status).toBe(200);
    expect(findMany.mock.calls[0][0].orderBy).toEqual([{ name: 'asc' }, { id: 'asc' }]);
  });
});

describe('fetchAllClients', () => {
  it('recorre todas las páginas hasta el total', async () => {
    const pages: Record<number, { clients: { id: string }[]; total: number; cadence: null }> = {
      1: { clients: Array.from({ length: 500 }, (_, i) => ({ id: `a${i}` })), total: 1100, cadence: null },
      2: { clients: Array.from({ length: 500 }, (_, i) => ({ id: `b${i}` })), total: 1100, cadence: null },
      3: { clients: Array.from({ length: 100 }, (_, i) => ({ id: `c${i}` })), total: 1100, cadence: null },
    };
    const calls: string[] = [];
    const fake = async (url: string) => { calls.push(url); const p = Number(new URL(url, 'http://x').searchParams.get('page')); return new Response(JSON.stringify(pages[p])); };
    const r = await fetchAllClients(fake as any);
    expect(r.clients).toHaveLength(1100);
    expect(calls).toHaveLength(3);
  });

  it('se detiene si una página llega vacía (sin bucles infinitos)', async () => {
    const fake = async () => new Response(JSON.stringify({ clients: [], total: 999, cadence: null }));
    const r = await fetchAllClients(fake as any);
    expect(r.clients).toHaveLength(0);
  });

  it('un error de la API se propaga', async () => {
    const fake = async () => new Response('{"error":"x"}', { status: 500 });
    await expect(fetchAllClients(fake as any)).rejects.toThrow();
  });
});
