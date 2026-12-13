import { adminRoute } from '@/lib/public-api/admin';
import { json, readJson } from '@/lib/public-api/http';
import { deleteEndpoint, updateEndpoint } from '@/lib/public-api/endpoints';

type P = { id: string };

export const PATCH = adminRoute<P>(async ({ req, user, params }) =>
  json(await updateEndpoint(user.shopId, params.id, await readJson(req))));

export const DELETE = adminRoute<P>(async ({ user, params }) => json(await deleteEndpoint(user.shopId, params.id)));
