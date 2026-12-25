import { prisma } from '@/lib/db';
import { adminRoute } from '@/lib/public-api/admin';
import { json, readJson } from '@/lib/public-api/http';
import { resolveConflict } from '@/lib/pms/settings';

export const POST = adminRoute(async ({ req, user, params }) =>
  json(await resolveConflict(prisma, user.shopId, params.id, (await readJson(req)).action)));
