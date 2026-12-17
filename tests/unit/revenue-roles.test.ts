/**
 * D1 — Profesionales y responsables de equipo veían ingresos por API aunque el menú no se
 * los ofrece. Decisión: la API aplica los mismos roles que el menú.
 *   Finanzas → solo el dueño. Analíticas, Impacto y Resumen → dueño y responsable.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { auth } = vi.hoisted(() => ({ auth: { role: 'PROFESSIONAL' } }));
vi.mock('@/lib/auth-middleware', async (orig) => {
  const real: any = await orig();
  const user = () => ({ id: 'u', shopId: 's1', role: auth.role });
  return {
    ...real,
    withAuth: async (h: any) => h(user()),
    withAuthAndRole: async (h: any, _r: unknown, roles: string[]) => (roles.includes(auth.role) ? h(user()) : new Response('{}', { status: 403 })),
    requireAuth: async () => user(),
    requireRole: async (_r: unknown, roles: string[]) => { if (!roles.includes(auth.role)) throw new Error('Forbidden'); return user(); },
  };
});
// Las consultas no importan aquí: solo el permiso. Cualquier acceso a la base devuelve vacío.
const empty: any = new Proxy({}, { get: () => new Proxy(() => Promise.resolve(null), { get: () => async () => [], apply: async () => [] }) });
vi.mock('@/lib/database', () => ({ db: empty }));
vi.mock('@/lib/db', () => ({ prisma: empty }));

const call = async (path: string) => {
  const mod: any = await import(`@/app/api/${path}/route`);
  const req: any = new Request(`http://x/api/${path}`);
  req.nextUrl = new URL(req.url);
  // Un fallo del mock de base de datos no es un 403: lo que se prueba es el permiso.
  try { return (await mod.GET(req)).status; } catch { return 500; }
};

const CASES: [string, string[]][] = [
  ['finance/summary', ['ORG_ADMIN', 'SUPER_ADMIN']],
  ['analytics', ['ORG_ADMIN', 'SUPER_ADMIN', 'TEAM_LEADER']],
  ['analytics/outcomes', ['ORG_ADMIN', 'SUPER_ADMIN', 'TEAM_LEADER']],
  ['dashboard/stats', ['ORG_ADMIN', 'SUPER_ADMIN', 'TEAM_LEADER']],
  ['dashboard/value', ['ORG_ADMIN', 'SUPER_ADMIN', 'TEAM_LEADER']],
];

describe('ingresos solo para quien los tiene en el menú', () => {
  beforeEach(() => { auth.role = 'PROFESSIONAL'; });
  for (const [path, allowed] of CASES) {
    for (const role of ['PROFESSIONAL', 'TEAM_LEADER', 'ORG_ADMIN']) {
      const ok = allowed.includes(role);
      it(`${role} ${ok ? 'puede' : 'no puede'} leer /api/${path}`, async () => {
        auth.role = role;
        const status = await call(path);
        if (ok) expect(status).not.toBe(403);
        else expect(status).toBe(403);
      });
    }
  }
});
