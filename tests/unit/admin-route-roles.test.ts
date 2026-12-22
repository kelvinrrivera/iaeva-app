/**
 * Revisión de seguridad 2026-12-22, M1: rutas de administración que solo pedían sesión.
 *
 * Un PROFESSIONAL podía cambiar el número de WhatsApp, borrar plantillas, enviar mensajes
 * masivos de reactivación, tocar la conexión con Google Calendar o el catálogo de bonos.
 * Cada ruta debe declarar qué roles la usan; aquí se comprueba la lista exacta.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { seen } = vi.hoisted(() => ({ seen: [] as (string[] | null)[] }));

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: async () => {
    seen.push(null);
    return new Response('{}', { status: 200 });
  },
  withAuthAndRole: async (_h: unknown, _r: unknown, roles: string[]) => {
    seen.push(roles);
    return new Response('{}', { status: 403 });
  },
  requireAuth: async () => {
    seen.push(null);
    throw new Error('Unauthorized');
  },
  requireRole: async (_r: unknown, roles: string[]) => {
    seen.push(roles);
    throw new Error('Forbidden');
  },
  authErrorResponse: (e: Error) =>
    new Response('{}', { status: e?.message === 'Forbidden' ? 403 : 401 }),
}));
vi.mock('@/lib/database', () => ({ db: {} }));
vi.mock('@/lib/db', () => ({ prisma: {}, db: {} }));

const ADMIN = ['SUPER_ADMIN', 'ORG_ADMIN'];
const MANAGER = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER'];

type Case = [route: string, method: string, roles: string[], params?: Record<string, string>];

const CASES: Case[] = [
  ['whatsapp/embedded-signup', 'POST', ADMIN],
  ['whatsapp/register-phone', 'POST', ADMIN],
  ['whatsapp/templates', 'POST', ADMIN],
  ['whatsapp/templates/[id]', 'POST', ADMIN, { id: 't1' }],
  ['whatsapp/templates/[id]', 'DELETE', ADMIN, { id: 't1' }],
  ['whatsapp/bot-schedule', 'POST', MANAGER],
  ['reminders/config', 'POST', MANAGER],
  ['calendar/connect', 'POST', MANAGER],
  ['calendar/callback', 'GET', MANAGER],
  ['calendar/settings', 'PUT', MANAGER],
  ['calendar/settings', 'DELETE', MANAGER],
  ['calendar/ics', 'POST', MANAGER],
  ['calendar/ics', 'DELETE', MANAGER],
  ['calendar/sync', 'POST', MANAGER],
  ['locations', 'POST', MANAGER],
  ['locations/[id]', 'PUT', MANAGER, { id: 'l1' }],
  ['locations/[id]', 'DELETE', MANAGER, { id: 'l1' }],
  ['memberships/plans', 'POST', MANAGER],
  ['clients/reactivate', 'POST', MANAGER],
];

describe('rutas de administración — roles exigidos', () => {
  beforeEach(() => {
    seen.length = 0;
  });

  it.each(CASES)('%s %s', async (route, method, roles, params) => {
    const mod = await import(`@/app/api/${route}/route`);
    const handler = mod[method] as (req: Request, ctx?: unknown) => Promise<Response>;
    const req = new Request(`http://x/api/${route}`, {
      method,
      ...(method === 'GET' ? {} : { body: '{}', headers: { 'content-type': 'application/json' } }),
    });
    const res = await handler(req, params ? { params: Promise.resolve(params) } : undefined);

    expect(seen[0]).toEqual(roles);
    expect(res.status).toBe(403);
  });
});
