/**
 * E2E-M8 — Entradas inválidas respondían 500: `POST /api/shop/hours {}` y
 * `POST /api/availability/blocks {}`. Y cualquier miembro del personal podía reescribir
 * el horario de la clínica, que el panel solo ofrece al dueño.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { auth, db } = vi.hoisted(() => ({
  auth: { user: { id: 'u1', shopId: 'shop-A', role: 'ORG_ADMIN' } as any },
  db: {
    $transaction: vi.fn(async (fn: any) => fn({ shopAvailability: { deleteMany: vi.fn(), createMany: vi.fn() } })),
    professional: { findFirst: vi.fn(), findMany: vi.fn(async () => [{ id: 'p1' }]) },
    timeBlock: { create: vi.fn() },
  },
}));
vi.mock('@/lib/auth-middleware', () => ({
  withAuth: async (h: any) => h(auth.user),
  withAuthAndRole: async (h: any, _r: unknown, roles: string[]) =>
    roles.includes(auth.user.role) ? h(auth.user) : new Response('{}', { status: 403 }),
}));
vi.mock('@/lib/database', () => ({ db }));

const post = (body: unknown) => new Request('http://x', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });

describe('POST /api/shop/hours', () => {
  beforeEach(() => { auth.user = { id: 'u1', shopId: 'shop-A', role: 'ORG_ADMIN' }; db.$transaction.mockClear(); });

  it('{} responde 400 sin tocar la base', async () => {
    const { POST } = await import('@/app/api/shop/hours/route');
    expect((await POST(post({}))).status).toBe(400);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it('JSON roto responde 400', async () => {
    const { POST } = await import('@/app/api/shop/hours/route');
    expect((await POST(post('{no'))).status).toBe(400);
  });
  it('hora con formato inválido responde 400', async () => {
    const { POST } = await import('@/app/api/shop/hours/route');
    expect((await POST(post({ schedules: [{ dayOfWeek: 1, startTime: '9am', endTime: '18:00', active: true }] }))).status).toBe(400);
  });
  it('un horario válido se guarda', async () => {
    const { POST } = await import('@/app/api/shop/hours/route');
    expect((await POST(post({ schedules: [{ dayOfWeek: 1, startTime: '09:00', endTime: '18:00', active: true }] }))).status).toBe(200);
  });
  it('un profesional no puede cambiar el horario de la clínica', async () => {
    auth.user = { id: 'u2', shopId: 'shop-A', role: 'PROFESSIONAL' };
    const { POST } = await import('@/app/api/shop/hours/route');
    expect((await POST(post({ schedules: [] }))).status).toBe(403);
  });
});

describe('POST /api/availability/blocks', () => {
  beforeEach(() => { db.professional.findFirst.mockReset().mockResolvedValue({ id: 'p1' }); db.timeBlock.create.mockReset().mockResolvedValue({ id: 'b1' }); });

  it('{} responde 400', async () => {
    const { POST } = await import('@/app/api/availability/blocks/route');
    expect((await POST(post({}))).status).toBe(400);
    expect(db.timeBlock.create).not.toHaveBeenCalled();
  });
  it('fecha inválida responde 400', async () => {
    const { POST } = await import('@/app/api/availability/blocks/route');
    expect((await POST(post({ professionalId: 'p1', startTime: 'ayer', endTime: '2026-12-20T10:00:00Z' }))).status).toBe(400);
  });
  it('fin antes del inicio responde 400', async () => {
    const { POST } = await import('@/app/api/availability/blocks/route');
    expect((await POST(post({ professionalId: 'p1', startTime: '2026-12-20T10:00:00Z', endTime: '2026-12-20T09:00:00Z' }))).status).toBe(400);
  });
  it('tipo desconocido responde 400', async () => {
    const { POST } = await import('@/app/api/availability/blocks/route');
    expect((await POST(post({ professionalId: 'p1', type: 'fiesta', startTime: '2026-12-20T09:00:00Z', endTime: '2026-12-20T10:00:00Z' }))).status).toBe(400);
  });
  it('un bloqueo válido se crea', async () => {
    const { POST } = await import('@/app/api/availability/blocks/route');
    expect((await POST(post({ professionalId: 'p1', startTime: '2026-12-20T09:00:00Z', endTime: '2026-12-20T10:00:00Z' }))).status).toBe(200);
  });
});

describe('POST /api/upload/image', () => {
  it('un cuerpo que no es multipart responde 400, no 500', async () => {
    vi.resetModules();
    vi.doMock('@/lib/auth-middleware', async (orig) => ({ ...(await orig() as any), requireAuth: async () => ({ id: 'u1', shopId: 'shop-A', role: 'ORG_ADMIN' }) }));
    const { POST } = await import('@/app/api/upload/image/route');
    const res = await POST(new Request('http://x', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }) as any);
    expect(res.status).toBe(400);
  });
});
