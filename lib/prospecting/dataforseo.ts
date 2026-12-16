/**
 * Cliente mínimo de DataForSEO Business Listings (fichas de Google Maps).
 * Credenciales: DATAFORSEO_MAIL y DATAFORSEO_PASSWORD (las que ya usa el proyecto).
 */

export type Listing = {
  placeId: string;
  name: string;
  website?: string;
  phone?: string;
  rating?: number;
  reviewCount?: number;
  category: string;
  city: string;
  country: string;
  /** Temas de las reseñas con su número de menciones (`place_topics`). */
  topics: Record<string, number> | null;
  /** Emails que la propia ficha publica (`contact_info`). */
  emails?: string[];
};

export type ListingQuery = { country: string; city: string; lat: number; lng: number; category: string; limit: number };

type RawItem = {
  place_id?: string; title?: string; url?: string | null; phone?: string | null; category?: string;
  rating?: { value?: number; votes_count?: number } | null;
  address_info?: { city?: string; country_code?: string } | null;
  place_topics?: Record<string, number> | null;
  contact_info?: Array<{ type?: string; value?: string }> | null;
};

export function mapListing(x: RawItem, q: Pick<ListingQuery, 'country' | 'city' | 'category'>): Listing | null {
  if (!x.place_id || !x.title) return null;
  const emails = (x.contact_info ?? [])
    .filter((c) => (c.type ?? '').toLowerCase().includes('mail') && c.value)
    .map((c) => c.value!.toLowerCase());
  return {
    placeId: x.place_id,
    name: x.title,
    website: x.url ?? undefined,
    phone: x.phone ?? undefined,
    rating: x.rating?.value ?? undefined,
    reviewCount: x.rating?.votes_count ?? undefined,
    category: q.category,
    city: q.city,
    country: (x.address_info?.country_code ?? q.country).toUpperCase(),
    topics: x.place_topics ?? null,
    emails: emails.length ? emails : undefined,
  };
}

export async function searchBusinessListings(q: ListingQuery): Promise<{ items: Listing[]; costUsd: number }> {
  const login = process.env.DATAFORSEO_MAIL;
  const password = process.env.DATAFORSEO_PASSWORD;
  if (!login || !password) throw new Error('DATAFORSEO_MAIL/DATAFORSEO_PASSWORD no configurados');
  const res = await fetch('https://api.dataforseo.com/v3/business_data/business_listings/search/live', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${login}:${password}`).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify([{ categories: [q.category], location_coordinate: `${q.lat},${q.lng},15`, limit: q.limit }]),
    signal: AbortSignal.timeout(45_000),
  });
  const json = (await res.json()) as {
    status_code?: number;
    tasks?: Array<{ status_code?: number; status_message?: string; cost?: number; result?: Array<{ items?: RawItem[] }> }>;
  };
  const task = json.tasks?.[0];
  if (!task || task.status_code !== 20000) {
    throw new Error(`DataForSEO: ${task?.status_message ?? json.status_code ?? res.status}`);
  }
  const items = (task.result?.[0]?.items ?? []).map((x) => mapListing(x, q)).filter((x): x is Listing => !!x);
  return { items, costUsd: task.cost ?? 0 };
}
