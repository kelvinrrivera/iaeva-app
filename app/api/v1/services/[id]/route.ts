import { prisma } from '@/lib/db';
import {
  apiHandler, conflictExternalId, idFilter, isUniqueViolation, notFound, optionalString, readJson,
} from '@/lib/public-api/http';
import { serializeService } from '@/lib/public-api/serialize';

type P = { id: string };

async function load(shopId: string, raw: string) {
  const s = await prisma.service.findFirst({ where: { ...idFilter(raw), shopId } });
  if (!s) throw notFound('Servicio');
  return s;
}

export const GET = apiHandler<P>('read', async ({ ctx, params }) =>
  serializeService(await load(ctx.shop.id, params.id), ctx.shop.currency));

/** PATCH /v1/services/{id} — solo `external_id`: el catálogo se gestiona en IAEVA. */
export const PATCH = apiHandler<P>('write', async ({ req, ctx, params }) => {
  const s = await load(ctx.shop.id, params.id);
  const externalId = optionalString(await readJson(req), 'external_id', 200);
  if (externalId === undefined) return serializeService(s, ctx.shop.currency);
  try {
    const u = await prisma.service.update({ where: { id: s.id }, data: { externalId } });
    return serializeService(u, ctx.shop.currency);
  } catch (e) {
    if (isUniqueViolation(e)) throw conflictExternalId();
    throw e;
  }
});
