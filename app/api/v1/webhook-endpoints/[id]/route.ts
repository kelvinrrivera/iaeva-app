import { apiHandler, readJson } from '@/lib/public-api/http';
import { serializeWebhookEndpoint } from '@/lib/public-api/serialize';
import { deleteEndpoint, loadEndpoint, updateEndpoint } from '@/lib/public-api/endpoints';

type P = { id: string };

export const GET = apiHandler<P>('read', async ({ ctx, params }) =>
  serializeWebhookEndpoint(await loadEndpoint(ctx.shop.id, params.id)));

export const PATCH = apiHandler<P>('write', async ({ req, ctx, params }) =>
  updateEndpoint(ctx.shop.id, params.id, await readJson(req)));

export const DELETE = apiHandler<P>('write', async ({ ctx, params }) => deleteEndpoint(ctx.shop.id, params.id));
