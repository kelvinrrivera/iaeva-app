import { apiHandler } from '@/lib/public-api/http';
import { loadEndpoint } from '@/lib/public-api/endpoints';
import { sendTestEvent } from '@/lib/public-api/webhooks';

/** POST /v1/webhook-endpoints/{id}/test — envía un evento `ping` firmado y devuelve el resultado. */
export const POST = apiHandler<{ id: string }>('write', async ({ ctx, params }) => {
  await loadEndpoint(ctx.shop.id, params.id);
  const r = await sendTestEvent(params.id, ctx.shop.id);
  return { object: 'webhook_test', delivered: r.ok, status_code: r.statusCode, error: r.error };
});
