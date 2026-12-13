import { prisma } from '@/lib/db';
import { apiHandler, readJson } from '@/lib/public-api/http';
import { serializeBlock } from '@/lib/public-api/serialize';
import { blockWriteData, loadBlock } from '@/lib/public-api/blocks';

type P = { id: string };

export const GET = apiHandler<P>('read', async ({ ctx, params }) =>
  serializeBlock(await loadBlock(ctx, params.id), ctx.shop.timezone));

export const PATCH = apiHandler<P>('write', async ({ req, ctx, params }) => {
  const current = await loadBlock(ctx, params.id);
  const data = await blockWriteData(ctx, await readJson(req), current);
  const row = await prisma.timeBlock.update({ where: { id: current.id }, data });
  return serializeBlock(row, ctx.shop.timezone);
});

export const DELETE = apiHandler<P>('write', async ({ ctx, params }) => {
  const current = await loadBlock(ctx, params.id);
  await prisma.timeBlock.delete({ where: { id: current.id } });
  return { object: 'block', id: current.id, deleted: true };
});
