import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { parseApiDateTime } from '@/lib/time/zoned';
import {
  afterCursor, apiHandler, decodeCursor, json, page, parseInstantParam, parseLimit, readJson,
} from '@/lib/public-api/http';
import { serializeBlock } from '@/lib/public-api/serialize';
import { resolveRef } from '@/lib/public-api/appointments';
import { upsertBlock } from '@/lib/public-api/blocks';

export const GET = apiHandler('read', async ({ req, ctx }) => {
  const url = new URL(req.url);
  const tz = ctx.shop.timezone;
  const limit = parseLimit(url);
  const where: Prisma.TimeBlockWhereInput = {
    professional: { shopId: ctx.shop.id },
    ...afterCursor(decodeCursor(url.searchParams.get('cursor'))),
  };
  const from = parseInstantParam(url, 'from', tz, parseApiDateTime);
  const to = parseInstantParam(url, 'to', tz, parseApiDateTime);
  if (to) where.startTime = { lt: to };
  if (from) where.endTime = { gt: from };
  const updatedSince = parseInstantParam(url, 'updated_since', tz, parseApiDateTime);
  if (updatedSince) where.updatedAt = { gte: updatedSince };
  const pro = url.searchParams.get('professional_id');
  if (pro) where.professionalId = await resolveRef(ctx, 'professional', pro, 'professional_id');

  const rows = await prisma.timeBlock.findMany({ where, orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }], take: limit + 1 });
  return { object: 'list', ...page(rows, limit, (b) => serializeBlock(b, tz)) };
});

/** POST /v1/blocks — crea, o actualiza si ya existe uno con el mismo `external_id`. */
export const POST = apiHandler('write', async ({ req, ctx }) => {
  const { created, block } = await upsertBlock(ctx, await readJson(req));
  return json(block, created ? 201 : 200);
});
