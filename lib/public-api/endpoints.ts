/**
 * Alta y edición de endpoints de webhook. Lo usan la API (`/v1/webhook-endpoints`) y el
 * panel (`/api/integrations/webhooks`), así que las reglas viven en un solo sitio.
 */

import { prisma } from '@/lib/db';
import { encryptSecret } from '@/lib/security/secret-box';
import { ApiError, invalid, notFound, optionalString } from './http';
import { checkWebhookUrl, generateWebhookSecret, normalizeEvents } from './webhooks';
import { serializeWebhookEndpoint } from './serialize';

export const MAX_ENDPOINTS_PER_SHOP = 5;

export async function createEndpoint(shopId: string, body: Record<string, unknown>) {
  const url = optionalString(body, 'url', 2000);
  if (!url) throw invalid('Falta «url».', { field: 'url' });
  const urlError = checkWebhookUrl(url);
  if (urlError) throw invalid(urlError, { field: 'url' });
  const events = normalizeEvents(body.events);
  if (!events) throw invalid('«events» debe ser una lista de eventos válidos (o «*»).', { field: 'events' });
  const description = optionalString(body, 'description', 200) ?? null;

  const count = await prisma.webhookEndpoint.count({ where: { shopId } });
  if (count >= MAX_ENDPOINTS_PER_SHOP) {
    throw new ApiError(409, 'limit_reached', `Máximo ${MAX_ENDPOINTS_PER_SHOP} endpoints por clínica.`);
  }

  const secret = generateWebhookSecret();
  const row = await prisma.webhookEndpoint.create({
    data: {
      shopId,
      url,
      events,
      description,
      secret: encryptSecret(secret, { shopId, field: 'webhook_secret' }),
    },
  });
  // El secreto solo se devuelve aquí. Después no se puede consultar.
  return { ...serializeWebhookEndpoint(row), secret };
}

export async function loadEndpoint(shopId: string, id: string) {
  const row = await prisma.webhookEndpoint.findFirst({ where: { id, shopId } });
  if (!row) throw notFound('Endpoint');
  return row;
}

export async function updateEndpoint(shopId: string, id: string, body: Record<string, unknown>) {
  await loadEndpoint(shopId, id);
  const data: { url?: string; events?: string[]; description?: string | null; active?: boolean; disabledAt?: null; consecutiveFailures?: number } = {};
  const url = optionalString(body, 'url', 2000);
  if (url !== undefined) {
    const urlError = url ? checkWebhookUrl(url) : 'Falta «url».';
    if (urlError) throw invalid(urlError, { field: 'url' });
    data.url = url!;
  }
  if (body.events !== undefined) {
    const events = normalizeEvents(body.events);
    if (!events) throw invalid('«events» debe ser una lista de eventos válidos (o «*»).', { field: 'events' });
    data.events = events;
  }
  const description = optionalString(body, 'description', 200);
  if (description !== undefined) data.description = description;
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') throw invalid('«active» debe ser true o false.', { field: 'active' });
    data.active = body.active;
    // Reactivar limpia la desactivación automática por fallos.
    if (body.active) Object.assign(data, { disabledAt: null, consecutiveFailures: 0 });
  }
  const row = await prisma.webhookEndpoint.update({ where: { id }, data });
  return serializeWebhookEndpoint(row);
}

export async function deleteEndpoint(shopId: string, id: string) {
  await loadEndpoint(shopId, id);
  await prisma.$transaction([
    prisma.webhookDelivery.deleteMany({ where: { endpointId: id } }),
    prisma.webhookEndpoint.delete({ where: { id } }),
  ]);
  return { object: 'webhook_endpoint', id, deleted: true };
}
