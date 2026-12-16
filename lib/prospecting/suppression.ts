/** Lista de bajas: gana sobre todo lo demás y se aplica por email, dominio del email y web. */
import { prisma } from '@/lib/db';
import type { SuppressionSets } from './policy';

export async function loadSuppression(): Promise<SuppressionSets> {
  const rows = await prisma.prospectSuppression.findMany({ select: { kind: true, value: true } });
  const sets: SuppressionSets = { emails: new Set(), emailDomains: new Set(), webDomains: new Set() };
  for (const r of rows) {
    if (r.kind === 'EMAIL') sets.emails.add(r.value);
    else if (r.kind === 'EMAIL_DOMAIN') sets.emailDomains.add(r.value);
    else sets.webDomains.add(r.value);
  }
  return sets;
}
