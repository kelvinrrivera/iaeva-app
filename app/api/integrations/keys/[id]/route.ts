import { prisma } from '@/lib/db';
import { adminRoute } from '@/lib/public-api/admin';
import { json, notFound } from '@/lib/public-api/http';

/** Revoca una clave. Deja de funcionar en la siguiente petición. */
export const DELETE = adminRoute<{ id: string }>(async ({ user, params }) => {
  const { count } = await prisma.apiKey.updateMany({
    where: { id: params.id, shopId: user.shopId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) throw notFound('Clave');
  return json({ ok: true });
});
