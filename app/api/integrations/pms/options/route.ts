import { prisma } from '@/lib/db';
import { adminRoute } from '@/lib/public-api/admin';
import { json } from '@/lib/public-api/http';
import { pmsOptions } from '@/lib/pms/settings';

/** Profesionales y sucursales del programa, leídos ahora. */
export const GET = adminRoute(async ({ user }) => json(await pmsOptions(prisma, user.shopId)));
