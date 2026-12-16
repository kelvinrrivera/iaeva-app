/** Dependencias reales del ciclo de descubrimiento (Prisma, DataForSEO, red). */
import { prisma } from '@/lib/db';
import { enabledCountries } from './config';
import { searchBusinessListings } from './dataforseo';
import type { DiscoveryDeps } from './discover';
import { fetchSite } from './fetch-site';
import { budgetUsd, monthSpend, recordSpend } from './spend';
import { loadSuppression } from './suppression';

export function realDiscoveryDeps(): DiscoveryDeps {
  return {
    enabledCountries: enabledCountries(),
    budgetUsd: budgetUsd(),
    combosPerRun: 6,
    monthSpend,
    recordSpend,
    search: searchBusinessListings,
    fetchSite,
    existingPlaceIds: async (ids) => {
      const rows = await prisma.prospectClinic.findMany({ where: { placeId: { in: ids } }, select: { placeId: true } });
      return new Set(rows.map((r) => r.placeId));
    },
    suppression: loadSuppression,
    insert: async (rows) => {
      await prisma.prospectClinic.createMany({ data: rows, skipDuplicates: true });
    },
  };
}
