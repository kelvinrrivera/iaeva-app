import { prisma } from '@/lib/db';
import { apiHandler } from '@/lib/public-api/http';
import { serializeProfessional } from '@/lib/public-api/serialize';

export const GET = apiHandler('read', async ({ ctx }) => {
  const rows = await prisma.professional.findMany({ where: { shopId: ctx.shop.id }, orderBy: { name: 'asc' } });
  return { object: 'list', data: rows.map(serializeProfessional), has_more: false, next_cursor: null };
});
