/**
 * Revisión de seguridad 2026-12-22, M6: el cron de renovación de tokens de Meta fallaba
 * abierto. Sin `CRON_SECRET` configurado, cualquiera podía lanzarlo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const findMany = vi.fn().mockResolvedValue([]);
vi.mock('@/lib/db', () => ({ prisma: { shop: { findMany, update: vi.fn() } } }));

const ORIGINAL = process.env.CRON_SECRET;

async function call(headers: Record<string, string> = {}) {
  vi.resetModules();
  const { GET } = await import('@/app/api/cron/refresh-meta-tokens/route');
  return GET(new Request('http://localhost/api/cron/refresh-meta-tokens', { headers }));
}

describe('cron refresh-meta-tokens', () => {
  beforeEach(() => findMany.mockClear());
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = ORIGINAL;
  });

  it('sin CRON_SECRET configurado rechaza la llamada', async () => {
    delete process.env.CRON_SECRET;
    const res = await call();
    expect(res.status).toBe(401);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('con un secreto incorrecto rechaza la llamada', async () => {
    process.env.CRON_SECRET = 'correcto';
    const res = await call({ authorization: 'Bearer otro' });
    expect(res.status).toBe(401);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('con el secreto correcto se ejecuta', async () => {
    process.env.CRON_SECRET = 'correcto';
    const res = await call({ authorization: 'Bearer correcto' });
    expect(res.status).toBe(200);
    expect(findMany).toHaveBeenCalled();
  });
});
