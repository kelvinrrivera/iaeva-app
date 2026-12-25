import { prisma } from '@/lib/db';
import { adminRoute } from '@/lib/public-api/admin';
import { json } from '@/lib/public-api/http';
import { syncPms } from '@/lib/pms/sync';

export const maxDuration = 60;

/** Iguala las agendas ahora, sin esperar al cron. */
export const POST = adminRoute(async ({ user }) => json(await syncPms(prisma, user.shopId)));
