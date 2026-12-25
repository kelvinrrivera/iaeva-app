/** «Ver como» solo puede quitar permisos, y solo a un administrador. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const s = vi.hoisted(() => ({ role: 'ORG_ADMIN', jar: new Map<string, string>(), session: true }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (s.jar.has(n) ? { name: n, value: s.jar.get(n) } : undefined), getAll: () => [], set: () => {} }) }));
vi.mock('@/lib/supabase/server', () => ({ createRouteHandlerClient: async () => ({}) }));
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({}) }));
vi.mock('@/lib/auth/session-user', () => ({ verifiedSessionUser: async () => (s.session ? { id: 'u1', email: 'a@ejemplo.test', phone: '' } : null) }));
vi.mock('@/lib/db', () => ({ prisma: { membership: { findMany: async () => [{ id: 'm1', shopId: 'a', role: s.role }] } } }));
vi.mock('@/lib/database', () => ({ db: {
  professional: { findFirst: async ({ where }: { where: { id?: string } }) => (!where.id || where.id === 'p1' ? { id: 'p1' } : null) },
  appointment: { groupBy: async () => [{ professionalId: 'p2' }] },
  user: { findUnique: async () => ({ id: 'u1', memberships: [{ shopId: 'a', role: s.role }, { shopId: 'b', role: s.role }] }) } } }));

import { POST } from '@/app/api/auth/view-as/route';
import { requireAuth, requireRole } from '@/lib/auth-middleware';
import { getProfileWithMembership } from '@/lib/auth-utils';
import { VIEW_AS_COOKIE, effectiveView, viewAsValue } from '@/lib/auth/view-as';

const req = (body?: unknown) => new NextRequest('https://app.iaeva.com/api/auth/view-as', { method: 'POST', body: JSON.stringify(body ?? {}) });
const view = (v: string) => s.jar.set(VIEW_AS_COOKIE, v);

beforeEach(() => { s.role = 'ORG_ADMIN'; s.session = true; s.jar.clear(); });

describe('la cookie nunca da más permisos', () => {
  it.each(['PROFESSIONAL', 'TEAM_LEADER', 'CUSTOMER'] as const)('%s no puede usar vistas', async (role) => {
    s.role = role;
    view(viewAsValue('TEAM_LEADER', 'u1', 'a'));
    expect((await requireAuth(req())).role).toBe(role);
    expect((await POST(req({ role: 'TEAM_LEADER' }))).status).toBe(403);
  });

  it('un valor manipulado, de otra persona o de otra clínica no hace nada', () => {
    const who = { userId: 'u1', shopId: 'a' };
    for (const c of ['SUPER_ADMIN.u1.a', 'ORG_ADMIN.u1.a', 'PROFESSIONAL', viewAsValue('PROFESSIONAL', 'u2', 'a'), viewAsValue('PROFESSIONAL', 'u1', 'b'), '']) {
      expect(effectiveView('ORG_ADMIN', who, c)).toEqual({ role: 'ORG_ADMIN', viewProfessionalId: null });
    }
    expect(effectiveView(null, who, viewAsValue('PROFESSIONAL', 'u1', 'a')).role).toBeNull();
  });
});

describe('en la vista mandan los permisos del rol, también en las API', () => {
  it('como profesional, lo que es solo de administrador se rechaza', async () => {
    await expect(requireRole(req(), ['ORG_ADMIN'])).resolves.toMatchObject({ role: 'ORG_ADMIN' });
    view(viewAsValue('PROFESSIONAL', 'u1', 'a'));
    await expect(requireRole(req(), ['ORG_ADMIN'])).rejects.toThrow('Forbidden');
    await expect(requireRole(req(), ['PROFESSIONAL'])).resolves.toMatchObject({ role: 'PROFESSIONAL', realRole: 'ORG_ADMIN' });
  });

  it('el panel recibe el mismo rol, y solo en la clínica de la vista', async () => {
    view(viewAsValue('PROFESSIONAL', 'u1', 'a'));
    const p = await getProfileWithMembership();
    expect(p!.memberships.map((m) => [m.shopId, m.role, m.realRole])).toEqual([['a', 'PROFESSIONAL', 'ORG_ADMIN'], ['b', 'ORG_ADMIN', 'ORG_ADMIN']]);
  });
});

describe('POST /api/auth/view-as', () => {
  it('entra en una vista con una cookie que el navegador no puede leer', async () => {
    const c = (await POST(req({ role: 'PROFESSIONAL' }))).headers.get('set-cookie') ?? '';
    expect(c).toContain(`${VIEW_AS_COOKIE}=PROFESSIONAL.u1.a`);
    expect(c.toLowerCase()).toContain('httponly');
  });

  it('la vista de profesional lleva de quién es la agenda: el elegido o, si no, el que más citas tiene', async () => {
    expect((await POST(req({ role: 'PROFESSIONAL' }))).headers.get('set-cookie')).toContain('PROFESSIONAL.u1.a.p2');
    expect((await POST(req({ role: 'PROFESSIONAL', professionalId: 'p1' }))).headers.get('set-cookie')).toContain('PROFESSIONAL.u1.a.p1');
    expect((await POST(req({ role: 'PROFESSIONAL', professionalId: 'de-otra-clinica' }))).status).toBe(404);
    view(viewAsValue('PROFESSIONAL', 'u1', 'a', 'p1'));
    expect(await requireAuth(req())).toMatchObject({ role: 'PROFESSIONAL', viewProfessionalId: 'p1' });
  });

  it('en la vista de recepción manda su lista cerrada, y se puede salir', async () => {
    view(viewAsValue('RECEPTIONIST', 'u1', 'a'));
    await expect(requireAuth(new NextRequest('https://app.iaeva.com/api/finance/summary'))).rejects.toThrow('Forbidden');
    expect((await POST(req({ role: null }))).status).toBe(200);
  });

  it('desde dentro de una vista se puede volver a administrador', async () => {
    view(viewAsValue('PROFESSIONAL', 'u1', 'a'));
    const res = await POST(req({ role: null }));
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  it('rechaza vistas que no existen y peticiones sin sesión', async () => {
    for (const role of ['ORG_ADMIN', 'SUPER_ADMIN', 'CUSTOMER', 7]) expect((await POST(req({ role }))).status).toBe(400);
    s.session = false;
    expect((await POST(req({ role: null }))).status).toBe(401);
  });
});
