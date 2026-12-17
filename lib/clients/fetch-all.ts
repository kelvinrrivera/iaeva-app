/**
 * Carga la lista completa de pacientes recorriendo las páginas de `/api/clients`
 * (E2E-M2). La pantalla filtra, cuenta segmentos y exporta en el navegador, así que
 * necesita la lista entera, no la primera página.
 */
export const CLIENTS_PAGE_SIZE = 500;

/** Tope de seguridad: 100 páginas de 500 = 50.000 pacientes. */
const MAX_PAGES = 100;

export async function fetchAllClients<T = unknown, C = unknown>(
  fetcher: (url: string, init?: RequestInit) => Promise<Response> = fetch,
): Promise<{ clients: T[]; cadence: C | null; total: number }> {
  const clients: T[] = [];
  let cadence: C | null = null;
  let total = 0;

  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await fetcher(`/api/clients?limit=${CLIENTS_PAGE_SIZE}&page=${page}`, { credentials: 'include' });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.error) throw new Error(data?.error || `HTTP ${res.status}`);

    const batch: T[] = Array.isArray(data.clients) ? data.clients : [];
    clients.push(...batch);
    cadence = data.cadence ?? cadence;
    total = typeof data.total === 'number' ? data.total : clients.length;

    if (batch.length === 0 || clients.length >= total || batch.length < CLIENTS_PAGE_SIZE) break;
  }

  return { clients, cadence, total };
}
