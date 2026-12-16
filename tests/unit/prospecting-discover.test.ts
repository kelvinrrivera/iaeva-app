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
    existingInboxes: async () => new Set(),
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

  it('dos sucursales con el mismo buzón: solo una entra en la secuencia', async () => {
    const { d, inserted } = deps({
      search: async () => ({ items: [listing({ placeId: 'p1' }), listing({ placeId: 'p2', city: 'Puebla' })], costUsd: 0.02 }),
    });
    await runDiscoveryCycle(now, d);
    expect(inserted.map((r) => r.status)).toEqual(['QUEUED', 'INELIGIBLE']);
  });

  it('un buzón que ya está en otra fila (de otro día) no se vuelve a encolar', async () => {
    const { d, inserted } = deps({ existingInboxes: async () => new Set(['sonrisa.mx']) });
    await runDiscoveryCycle(now, d);
    expect(inserted[0].status).toBe('INELIGIBLE');
  });

  it('el email de la agencia que hizo la web no es el de la clínica', async () => {
    const { d, inserted } = deps({ fetchSite: async () => '<footer>Diseñado por <a href="mailto:contacto@agenciaweb.com">Agencia</a></footer>' });
    await runDiscoveryCycle(now, d);
    expect(inserted[0]).toMatchObject({ status: 'INELIGIBLE', email: null });
  });

  it('acepta el email que la clínica declara en su ficha aunque sea de otro dominio', async () => {
    const { d, inserted } = deps({
      fetchSite: async () => '<p>sin email</p>',
      search: async () => ({ items: [listing({ emails: ['contacto@gmail.com'] })], costUsd: 0.02 }),
    });
    await runDiscoveryCycle(now, d);
    expect(inserted[0]).toMatchObject({ status: 'QUEUED', email: 'contacto@gmail.com' });
  });

  it('lee las webs en paralelo, como mucho 8 a la vez', async () => {
    let active = 0;
    let peak = 0;
    const items = Array.from({ length: 20 }, (_, i) => listing({ placeId: `p${i}`, website: `https://c${i}.mx` }));
    const { d, inserted } = deps({
      search: async () => ({ items, costUsd: 0.02 }),
      fetchSite: async (url) => {
        active++; peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return `<a href="mailto:info@${new URL(url).hostname}">x</a>`;
      },
    });
    await runDiscoveryCycle(now, d);
    expect(inserted).toHaveLength(20);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
  });
});
