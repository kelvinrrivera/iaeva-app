import { prisma } from '@/lib/db';
import {
  apiHandler, conflictExternalId, idFilter, isUniqueViolation, notFound, optionalString, readJson,
} from '@/lib/public-api/http';
import { serializeProfessional } from '@/lib/public-api/serialize';

type P = { id: string };

async function load(shopId: string, raw: string) {
  const p = await prisma.professional.findFirst({ where: { ...idFilter(raw), shopId } });
  if (!p) throw notFound('Profesional');
  return p;
}

export const GET = apiHandler<P>('read', async ({ ctx, params }) =>
  serializeProfessional(await load(ctx.shop.id, params.id)));

/** PATCH /v1/professionals/{id} — solo `external_id`, para enlazar con tu sistema. */
export const PATCH = apiHandler<P>('write', async ({ req, ctx, params }) => {
  const p = await load(ctx.shop.id, params.id);
  const externalId = optionalString(await readJson(req), 'external_id', 200);
  if (externalId === undefined) return serializeProfessional(p);
  try {
    return serializeProfessional(await prisma.professional.update({ where: { id: p.id }, data: { externalId } }));
  } catch (e) {
    if (isUniqueViolation(e)) throw conflictExternalId();
    throw e;
  }
});
