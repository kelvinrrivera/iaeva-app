import { prisma } from '@/lib/db';
import { adminRoute } from '@/lib/public-api/admin';
import { json, readJson } from '@/lib/public-api/http';
import { createEndpoint } from '@/lib/public-api/endpoints';
import { serializeWebhookEndpoint } from '@/lib/public-api/serialize';

export const GET = adminRoute(async ({ user }) => {
  const [endpoints, deliveries] = await Promise.all([
    prisma.webhookEndpoint.findMany({ where: { shopId: user.shopId }, orderBy: { createdAt: 'asc' } }),
    prisma.webhookDelivery.findMany({
      where: { shopId: user.shopId },
      orderBy: { createdAt: 'desc' },
      take: 25,
      select: {
        id: true, endpointId: true, eventType: true, status: true, attempts: true,
        lastStatusCode: true, lastError: true, createdAt: true, deliveredAt: true, nextAttemptAt: true,
      },
    }),
  ]);
  return json({ endpoints: endpoints.map(serializeWebhookEndpoint), deliveries });
});

export const POST = adminRoute(async ({ req, user }) => json(await createEndpoint(user.shopId, await readJson(req)), 201));
