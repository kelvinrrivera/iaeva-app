import { adminRoute } from '@/lib/public-api/admin';
import { json } from '@/lib/public-api/http';
import { loadEndpoint } from '@/lib/public-api/endpoints';
import { sendTestEvent } from '@/lib/public-api/webhooks';

export const POST = adminRoute<{ id: string }>(async ({ user, params }) => {
  await loadEndpoint(user.shopId, params.id);
  return json(await sendTestEvent(params.id, user.shopId));
});
