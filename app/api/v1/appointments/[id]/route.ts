import { apiHandler, readJson } from '@/lib/public-api/http';
import { serializeAppointment } from '@/lib/public-api/serialize';
import { loadAppointment, updateAppointment } from '@/lib/public-api/appointments';

type P = { id: string };

export const GET = apiHandler<P>('read', async ({ ctx, params }) =>
  serializeAppointment(await loadAppointment(ctx, params.id), ctx.shop.timezone));

/** PATCH /v1/appointments/{id} — reprogramar, cambiar estado, notas o external_id. */
export const PATCH = apiHandler<P>('write', async ({ req, ctx, params }) =>
  updateAppointment(ctx, params.id, await readJson(req)));
