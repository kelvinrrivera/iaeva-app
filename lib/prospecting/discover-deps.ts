/** Dependencias reales del ciclo de descubrimiento (Prisma, DataForSEO, red). */
import { prisma } from '@/lib/db';
import type { ControlState } from './control-store';
import { searchBusinessListings } from './dataforseo';
import type { DiscoveryDeps } from './discover';
import { fetchSite } from './fetch-site';
import { monthSpend, recordSpend } from './spend';
import { loadSuppression } from './suppression';

export function realDiscoveryDeps(control: ControlState): DiscoveryDeps {
  return {
    enabledCountries: control.countries,
    budgetUsd: control.monthlyBudgetUsd,
    combosPerRun: 4,
    monthSpend,
    recordSpend,
    search: searchBusinessListings,
    fetchSite,
    existingPlaceIds: async (ids) => {
      const rows = await prisma.prospectClinic.findMany({ where: { placeId: { in: ids } }, select: { placeId: true } });
      return new Set(rows.map((r) => r.placeId));
    },
    existingInboxes: async (keys) => {
      const rows = await prisma.prospectClinic.findMany({
        where: { status: { not: 'INELIGIBLE' }, OR: [{ email: { in: keys } }, { emailDomain: { in: keys } }] },
        select: { email: true, emailDomain: true },
      });
      const found = new Set<string>();
      for (const r of rows) {
        if (r.email && keys.includes(r.email)) found.add(r.email);
        if (r.emailDomain && keys.includes(r.emailDomain)) found.add(r.emailDomain);
      }
      return found;
    },
    suppression: loadSuppression,
    insert: async (rows) => {
      await prisma.prospectClinic.createMany({ data: rows, skipDuplicates: true });
    },
  };
}
