import { apiHandler, readJson } from '@/lib/public-api/http';
import { cancelAppointment } from '@/lib/public-api/appointments';

/** POST /v1/appointments/{id}/cancel — idempotente: cancelar dos veces no falla. */
export const POST = apiHandler<{ id: string }>('write', async ({ req, ctx, params }) =>
  cancelAppointment(ctx, params.id, await readJson(req)));
