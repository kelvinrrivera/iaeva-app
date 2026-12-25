/** Conexión directa con Dentalink o Medilink (lib/pms). Solo administradores de la clínica. */
import { prisma } from '@/lib/db';
import { adminRoute } from '@/lib/public-api/admin';
import { json, readJson } from '@/lib/public-api/http';
import { disconnectPms } from '@/lib/pms/connection';
import { activatePms, connectPms, pmsOverview } from '@/lib/pms/settings';

export const maxDuration = 60;

export const GET = adminRoute(async ({ user }) => json(await pmsOverview(prisma, user.shopId)));

/** Guarda el token (comprobado) y devuelve lo que hay para emparejar. */
export const POST = adminRoute(async ({ req, user }) => json(await connectPms(prisma, user.shopId, await readJson(req))));

/** Empareja profesionales y activa. */
export const PUT = adminRoute(async ({ req, user }) => {
  const body = await readJson(req);
  return json(await activatePms(prisma, user.shopId, body.links));
});

export const DELETE = adminRoute(async ({ user }) => {
  await disconnectPms(prisma, user.shopId);
  return json({ ok: true });
});
