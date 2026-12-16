/**
 * Ciclo diario de descubrimiento: busca clínicas en DataForSEO, lee su web y las deja en cola
 * si son elegibles. Toda la E/S llega por `deps` para poder probarlo sin red ni base.
 */

import { CATEGORIES, CITIES } from './cities';
import type { Listing, ListingQuery } from './dataforseo';
import {
  budgetExhausted, inboxKey, isColdEmailCountry, isGenericBusinessEmail, isOwnDomainEmail, isSuppressed, MIN_SCORE, scoreClinic,
  type SuppressionSets,
} from './policy';
import { isDirectoryDomain, painSignalsFromTopics, scanSite, webDomainOf } from './site-scan';

export type NewProspect = {
  placeId: string; name: string; country: string; city: string; category: string;
  website: string | null; webDomain: string | null; phone: string | null;
  rating: number | null; reviewCount: number | null;
  hasWhatsappLink: boolean; hasOnlineBooking: boolean;
  email: string | null; emailDomain: string | null; score: number;
  status: 'QUEUED' | 'INELIGIBLE' | 'SUPPRESSED';
  nextSendAt: Date | null;
};

export type DiscoveryDeps = {
  enabledCountries: readonly string[];
  budgetUsd: number;
  combosPerRun: number;
  monthSpend: (now: Date) => Promise<number>;
  recordSpend: (provider: 'DATAFORSEO', usd: number, now: Date) => Promise<void>;
  search: (q: ListingQuery) => Promise<{ items: Listing[]; costUsd: number }>;
  fetchSite: (url: string) => Promise<string | null>;
  existingPlaceIds: (ids: string[]) => Promise<Set<string>>;
  /** Claves de buzón (`inboxKey`) que ya tiene otra clínica no descartada. */
  existingInboxes: (keys: string[]) => Promise<Set<string>>;
  suppression: () => Promise<SuppressionSets>;
  insert: (rows: NewProspect[]) => Promise<void>;
};

const LISTINGS_PER_QUERY = 50;
/** Webs leídas a la vez: el cron tiene 300 s y cada web puede tardar hasta 8 s por página. */
const SITE_CONCURRENCY = 8;

/** `Promise.all` con un máximo de tareas a la vez; conserva el orden de entrada. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Recorre país × ciudad × categoría en orden estable; cada día avanza `combosPerRun`. */
export function combosFor(now: Date, enabled: readonly string[], perRun: number) {
  const combos = CITIES.filter((c) => isColdEmailCountry(c.country, enabled)).flatMap((c) =>
    CATEGORIES.map((category) => ({ ...c, category })),
  );
  if (combos.length === 0) return [];
  const day = Math.floor(now.getTime() / 86_400_000);
  const start = (day * perRun) % combos.length;
  return Array.from({ length: Math.min(perRun, combos.length) }, (_, i) => combos[(start + i) % combos.length]);
}

export async function runDiscoveryCycle(
  now: Date,
  deps: DiscoveryDeps,
): Promise<{ added: number; eligible: number; skippedBudget: boolean }> {
  const combos = combosFor(now, deps.enabledCountries, deps.combosPerRun);
  if (combos.length === 0) return { added: 0, eligible: 0, skippedBudget: false };

  let spent = await deps.monthSpend(now);
  if (budgetExhausted(spent, deps.budgetUsd)) return { added: 0, eligible: 0, skippedBudget: true };

  const suppression = await deps.suppression();
  // Buzones ya encolados en esta ejecución: dos sucursales con el mismo info@ no reciben dos secuencias.
  const seenInboxes = new Set<string>();
  let added = 0;
  let eligible = 0;

  for (const combo of combos) {
    if (budgetExhausted(spent, deps.budgetUsd)) return { added, eligible, skippedBudget: true };
    const { items, costUsd } = await deps.search({
      country: combo.country, city: combo.city, lat: combo.lat, lng: combo.lng,
      category: combo.category, limit: LISTINGS_PER_QUERY,
    });
    spent += costUsd;
    await deps.recordSpend('DATAFORSEO', costUsd, now);

    const known = await deps.existingPlaceIds(items.map((i) => i.placeId));
    const rows: NewProspect[] = [];
    const fresh = await mapLimit(
      items.filter((item) => !known.has(item.placeId)),
      SITE_CONCURRENCY,
      (item) => evaluate(item, now, deps, suppression),
    );
    const queuedKeys = fresh.filter((r) => r.status === 'QUEUED' && r.email).map((r) => inboxKey(r.email!));
    const taken = queuedKeys.length ? await deps.existingInboxes([...new Set(queuedKeys)]) : new Set<string>();
    for (const r of fresh) {
      if (r.status === 'QUEUED' && r.email) {
        const key = inboxKey(r.email);
        if (taken.has(key) || seenInboxes.has(key)) {
          r.status = 'INELIGIBLE';
          r.nextSendAt = null;
        } else seenInboxes.add(key);
      }
      rows.push(r);
    }
    if (rows.length) await deps.insert(rows);
    added += rows.length;
    eligible += rows.filter((r) => r.status === 'QUEUED').length;
  }
  return { added, eligible, skippedBudget: false };
}

async function evaluate(item: Listing, now: Date, deps: DiscoveryDeps, suppression: SuppressionSets): Promise<NewProspect> {
  const webDomain = webDomainOf(item.website);
  const ownSite = !!webDomain && !isDirectoryDomain(webDomain);
  const scan = ownSite && item.website
    ? scanSite((await deps.fetchSite(item.website).catch(() => null)) ?? '', item.website)
    : { emails: [], hasWhatsappLink: false, hasOnlineBooking: !!webDomain && /doctoralia|docplanner/.test(webDomain) };

  // De la web solo vale un buzón del propio dominio: el pie suele traer el email de la agencia que
  // la hizo. Lo que la clínica declara en su ficha sí vale aunque sea de otro dominio.
  const fromSite = scan.emails.filter((e) => ownSite && isOwnDomainEmail(e, webDomain!));
  const fromListing = item.emails ?? [];
  const candidates = [...fromSite, ...fromListing].filter(isGenericBusinessEmail);
  const email = candidates[0] ?? null;
  const score = scoreClinic({
    hasWhatsappLink: scan.hasWhatsappLink,
    hasOnlineBooking: scan.hasOnlineBooking,
    reviewCount: item.reviewCount ?? null,
    rating: item.rating ?? null,
    painSignals: painSignalsFromTopics(item.topics),
  });

  let status: NewProspect['status'] = 'INELIGIBLE';
  if (isSuppressed({ email, webDomain }, suppression)) status = 'SUPPRESSED';
  else if (email && score >= MIN_SCORE && isColdEmailCountry(item.country, deps.enabledCountries)) status = 'QUEUED';

  return {
    placeId: item.placeId, name: item.name, country: item.country, city: item.city, category: item.category,
    website: item.website ?? null, webDomain, phone: item.phone ?? null,
    rating: item.rating ?? null, reviewCount: item.reviewCount ?? null,
    hasWhatsappLink: scan.hasWhatsappLink, hasOnlineBooking: scan.hasOnlineBooking,
    email, emailDomain: email ? email.split('@')[1] : null, score, status,
    nextSendAt: status === 'QUEUED' ? now : null,
  };
}
