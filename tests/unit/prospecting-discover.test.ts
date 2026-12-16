import { describe, expect, it } from 'vitest';
import { runDiscoveryCycle, type DiscoveryDeps } from '@/lib/prospecting/discover';
import type { Listing } from '@/lib/prospecting/dataforseo';

const listing = (over: Partial<Listing> = {}): Listing => ({
  placeId: 'p1', name: 'Clínica Sonrisa', website: 'https://sonrisa.mx', phone: '+52155', rating: 4.7,
  reviewCount: 180, category: 'dentist', city: 'Ciudad de México', country: 'MX', topics: null, ...over,
});

function deps(over: Partial<DiscoveryDeps> = {}) {
  const inserted: Array<{ placeId: string; status: string; email: string | null }> = [];
  const searches: string[] = [];
  const d: DiscoveryDeps = {
    enabledCountries: ['MX'],
    budgetUsd: 100,
    combosPerRun: 1,
    monthSpend: async () => 0,
    recordSpend: async () => {},
    search: async (q) => { searches.push(`${q.country}:${q.city}:${q.category}`); return { items: [listing()], costUsd: 0.02 }; },
    fetchSite: async () => '<a href="mailto:info@sonrisa.mx">x</a><a href="https://wa.me/52155">w</a>',
    existingPlaceIds: async () => new Set(),
    suppression: async () => ({ emails: new Set(), emailDomains: new Set(), webDomains: new Set() }),
    insert: async (rows) => { inserted.push(...rows.map((r) => ({ placeId: r.placeId, status: r.status, email: r.email }))); },
    ...over,
  };
  return { d, inserted, searches };
}

const now = new Date('2026-12-20T06:15:00Z');

describe('runDiscoveryCycle', () => {
  it('encola una clínica elegible con su email genérico', async () => {
    const { d, inserted } = deps();
    const r = await runDiscoveryCycle(now, d);
    expect(r).toMatchObject({ added: 1, eligible: 1, skippedBudget: false });
    expect(inserted[0]).toEqual({ placeId: 'p1', status: 'QUEUED', email: 'info@sonrisa.mx' });
  });

  it('no duplica una clínica que ya existe', async () => {
    const { d, inserted } = deps({ existingPlaceIds: async () => new Set(['p1']) });
    expect((await runDiscoveryCycle(now, d)).added).toBe(0);
    expect(inserted).toEqual([]);
  });

  it('marca INELIGIBLE si el único email es de una persona', async () => {
    const { d, inserted } = deps({ fetchSite: async () => '<a href="mailto:dr.lopez@sonrisa.mx">x</a>' });
    await runDiscoveryCycle(now, d);
    expect(inserted[0].status).toBe('INELIGIBLE');
  });

  it('nunca busca en España aunque esté activada', async () => {
    const { d, searches } = deps({ enabledCountries: ['ES'], combosPerRun: 5 });
    await runDiscoveryCycle(now, d);
    expect(searches).toEqual([]);
  });

  it('con el tope del mes gastado no llama a DataForSEO', async () => {
    const { d, searches } = deps({ monthSpend: async () => 100 });
    const r = await runDiscoveryCycle(now, d);
    expect(r.skippedBudget).toBe(true);
    expect(searches).toEqual([]);
  });

  it('el mes nuevo reanuda aunque el anterior se agotara', async () => {
    const { d, searches } = deps({ monthSpend: async (n) => (n.getUTCMonth() === 11 ? 100 : 0) });
    expect((await runDiscoveryCycle(new Date('2027-01-01T06:15:00Z'), d)).skippedBudget).toBe(false);
    expect(searches.length).toBe(1);
  });

  it('no visita directorios: una ficha de Doctoralia queda INELIGIBLE sin descargar nada', async () => {
    let fetched = 0;
    const { d, inserted } = deps({
      search: async () => ({ items: [listing({ website: 'https://www.doctoralia.com.mx/dr-x' })], costUsd: 0.01 }),
      fetchSite: async () => { fetched++; return ''; },
    });
    await runDiscoveryCycle(now, d);
    expect(fetched).toBe(0);
    expect(inserted[0].status).toBe('INELIGIBLE');
  });

  it('una clínica suprimida por dominio queda SUPPRESSED', async () => {
    const { d, inserted } = deps({ suppression: async () => ({ emails: new Set(), emailDomains: new Set(), webDomains: new Set(['sonrisa.mx']) }) });
    await runDiscoveryCycle(now, d);
    expect(inserted[0].status).toBe('SUPPRESSED');
  });
});
