/**
 * Revisión de seguridad 2026-12-22, M2: `/api/shop` y `/api/auth/profile` devolvían la fila
 * entera de la clínica a cualquier miembro, incluido el enlace secreto del calendario
 * (`icsToken`, da acceso a las citas de todos los pacientes) y los tokens cifrados.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');

const SECRET_ROW = {
  id: 's1',
  name: 'Clínica',
  icsToken: 'ics_secreto',
  metaAccessToken: 'enc:meta',
  twilioAuthToken: 'enc:twilio',
  twilioAccountSid: 'AC123',
  googleCalendarRefreshToken: 'enc:google',
  googleOauthState: 'estado',
  googleOauthStateExpiresAt: new Date(),
};
const HIDDEN = Object.keys(SECRET_ROW).filter((k) => !['id', 'name'].includes(k));

const { state } = vi.hoisted(() => ({
  state: { user: { id: 'u1', role: 'PROFESSIONAL', shopId: 's1' } as Record<string, unknown> },
}));
vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (h: (u: unknown) => Promise<Response>) => h(state.user),
  withAuthAndRole: (h: (u: unknown) => Promise<Response>) => h(state.user),
  requireAuth: async () => state.user,
  requireRole: async () => state.user,
  authErrorResponse: () => null,
}));
const findUnique = vi.fn();
const update = vi.fn();
vi.mock('@/lib/database', () => ({ db: { professional: { findMany: async () => [{ id: 'p1' }] }, shop: { findUnique: (...a: unknown[]) => findUnique(...a), update: (...a: unknown[]) => update(...a) } } }));
vi.mock('@/lib/db', () => ({ prisma: { professional: { findMany: async () => [] }, shop: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));

describe('toShopResponse', () => {
  it('quita los secretos y conserva el resto', async () => {
    const { toShopResponse } = await import('@/lib/security/shop-secrets');
    const out = toShopResponse(SECRET_ROW) as Record<string, unknown>;
    for (const k of HIDDEN) expect(out).not.toHaveProperty(k);
    expect(out).toMatchObject({ id: 's1', name: 'Clínica' });
  });

  it('cubre todo campo de Shop con aspecto de secreto', async () => {
    const { SHOP_RESPONSE_HIDDEN_FIELDS } = await import('@/lib/security/shop-secrets');
    const schema = readFileSync(resolve(root, 'prisma/schema.prisma'), 'utf8');
    const model = schema.slice(schema.indexOf('model Shop {'), schema.indexOf('\n}', schema.indexOf('model Shop {')));
    const fields = [...model.matchAll(/^\s+(\w+)\s+\w/gm)].map((m) => m[1]);
    const secretLike = fields.filter((f) => /token|secret|oauthstate|password|accountsid/i.test(f) && !/expiresat$/i.test(f));
    expect(secretLike.length).toBeGreaterThan(0);
    for (const f of secretLike) expect(SHOP_RESPONSE_HIDDEN_FIELDS).toContain(f);
  });
});

describe('rutas', () => {
  beforeEach(() => {
    findUnique.mockReset();
    update.mockReset();
  });

  it('GET /api/shop no devuelve secretos', async () => {
    findUnique.mockResolvedValue({ ...SECRET_ROW, services: [], professionals: [] });
    const { GET } = await import('@/app/api/shop/route');
    const body = await (await GET(new Request('http://x/api/shop'))).json();
    for (const k of HIDDEN) expect(body).not.toHaveProperty(k);
    expect(body.name).toBe('Clínica');
  });

  it('PUT /api/shop no devuelve secretos', async () => {
    state.user = { id: 'u1', role: 'ORG_ADMIN', shopId: 's1' };
    findUnique.mockResolvedValue({ country: 'ES', timezone: 'Europe/Madrid', currency: 'EUR' });
    update.mockResolvedValue({ ...SECRET_ROW });
    const { PUT } = await import('@/app/api/shop/route');
    const res = await PUT(new Request('http://x/api/shop', { method: 'PUT', body: JSON.stringify({ name: 'Nueva' }) }));
    const body = await res.json();
    for (const k of HIDDEN) expect(body).not.toHaveProperty(k);
  });

  it('el enlace del calendario solo lo ven dueños y responsables', async () => {
    const { GET } = await import('@/app/api/calendar/settings/route');
    findUnique.mockResolvedValue({ googleCalendarSyncEnabled: false, googleCalendarId: null, googleCalendarSyncDirection: null, icsToken: 'ics_secreto' });

    state.user = { id: 'u1', role: 'PROFESSIONAL', shopId: 's1' };
    const prof = await (await GET(new Request('http://x') as never)).json();
    expect(JSON.stringify(prof)).not.toContain('ics_secreto');

    state.user = { id: 'u2', role: 'TEAM_LEADER', shopId: 's1' };
    const lead = await (await GET(new Request('http://x') as never)).json();
    expect(lead.icsToken).toBe('ics_secreto');
  });

  it('POST /api/auth/profile pasa las clínicas por toShopResponse', () => {
    const src = readFileSync(resolve(root, 'app/api/auth/profile/route.ts'), 'utf8');
    expect(src).toContain('toShopResponse');
  });
});
