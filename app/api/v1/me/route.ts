import { apiHandler } from '@/lib/public-api/http';

/** GET /v1/me — la clínica a la que pertenece la clave. Útil para comprobar la conexión. */
export const GET = apiHandler('read', async ({ ctx }) => ({
  object: 'clinic',
  id: ctx.shop.id,
  name: ctx.shop.name,
  timezone: ctx.shop.timezone,
  currency: ctx.shop.currency,
  country: ctx.shop.country,
  scopes: ctx.scopes,
}));
