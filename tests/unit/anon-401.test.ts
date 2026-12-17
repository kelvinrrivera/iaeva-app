/**
 * E2E-M8 — Rutas que llaman a `requireAuth` dentro de su propio try/catch respondían 500
 * a una petición sin sesión: el catch genérico se tragaba el «Unauthorized».
 */
import { describe, it, expect, vi } from 'vitest';

process.env.STRIPE_SECRET_KEY ||= 'sk_test_unit_fake';

vi.mock('@/lib/auth-middleware', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    requireAuth: async () => { throw new Error('Unauthorized'); },
    requireRole: async () => { throw new Error('Unauthorized'); },
  };
});

const ROUTES: [string, string][] = [
  ['analytics', 'GET'],
  ['billing/usage', 'GET'],
  ['billing/subscription', 'DELETE'],
  ['calendar/settings', 'GET'],
  ['locations', 'GET'],
  ['reminders/config', 'GET'],
  ['stripe/portal', 'POST'],
  ['calendar/sync', 'POST'],
  ['onboarding/complete', 'POST'],
  ['whatsapp/connect', 'GET'],
];

describe('sin sesión → 401, no 500', () => {
  for (const [path, method] of ROUTES) {
    it(`${method} /api/${path}`, async () => {
      const mod: any = await import(`@/app/api/${path}/route`);
      const req: any = new Request(`http://x/api/${path}`, { method, body: method === 'GET' ? undefined : '{}' });
      req.nextUrl = new URL(req.url);
      const res = await mod[method](req, { params: Promise.resolve({}) });
      expect(res.status).toBe(401);
    });
  }
});

describe('authErrorResponse', () => {
  it('traduce Unauthorized a 401 y Forbidden a 403; lo demás no', async () => {
    const { authErrorResponse } = await import('@/lib/auth-middleware');
    expect(authErrorResponse(new Error('Unauthorized'))?.status).toBe(401);
    expect(authErrorResponse(new Error('Forbidden'))?.status).toBe(403);
    expect(authErrorResponse(new Error('boom'))).toBeNull();
    expect(authErrorResponse('x')).toBeNull();
  });
});
