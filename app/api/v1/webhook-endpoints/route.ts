import { prisma } from '@/lib/db';
import { apiHandler, json, readJson } from '@/lib/public-api/http';
import { serializeWebhookEndpoint } from '@/lib/public-api/serialize';
import { createEndpoint } from '@/lib/public-api/endpoints';

export const GET = apiHandler('read', async ({ ctx }) => {
  const rows = await prisma.webhookEndpoint.findMany({ where: { shopId: ctx.shop.id }, orderBy: { createdAt: 'asc' } });
  return { object: 'list', data: rows.map(serializeWebhookEndpoint), has_more: false, next_cursor: null };
});

/** POST /v1/webhook-endpoints — devuelve `secret` una sola vez. */
export const POST = apiHandler('write', async ({ req, ctx }) =>
  json(await createEndpoint(ctx.shop.id, await readJson(req)), 201));
