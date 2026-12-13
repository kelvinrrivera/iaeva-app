import { prisma } from '@/lib/db';
import { apiHandler } from '@/lib/public-api/http';
import { serializeService } from '@/lib/public-api/serialize';

/** GET /v1/services — catálogo completo (pocos registros: sin paginación). */
export const GET = apiHandler('read', async ({ ctx }) => {
  const rows = await prisma.service.findMany({ where: { shopId: ctx.shop.id }, orderBy: { name: 'asc' } });
  return { object: 'list', data: rows.map((s) => serializeService(s, ctx.shop.currency)), has_more: false, next_cursor: null };
});
