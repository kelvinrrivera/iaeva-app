/**
 * Una página no puede escribir cookies: si la sesión caducada no se renueva antes, en el
 * middleware, la página intenta hacerlo y responde 500. Pasó en /admin y en la raíz.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ session: true }));

vi.mock('@supabase/ssr', () => ({
  createServerClient: (_u: string, _k: string, o: { cookies: { setAll: (c: unknown[]) => void } }) => ({ cookies: o.cookies }),
}));
vi.mock('@/lib/auth/session-user', () => ({
  verifiedSessionUser: async (c: { cookies: { setAll: (c: unknown[]) => void } }) => {
    if (!state.session) return null;
    c.cookies.setAll([{ name: 'sb-test', value: 'renovada', options: { path: '/' } }]);
    return { id: 'u1' };
  },
}));

import { middleware } from '@/middleware';

const visit = (path: string) => middleware(new NextRequest(`https://app.iaeva.com${path}`));

describe('renovación de la sesión antes de pintar la página', () => {
  beforeEach(() => { state.session = true; });

  it.each(['/', '/admin', '/admin/metricas', '/dashboard'])('%s recibe la sesión ya renovada', async (path) => {
    const res = await visit(path);
    expect(res.cookies.get('sb-test')?.value).toBe('renovada');
    expect(res.headers.get('x-middleware-request-cookie')).toContain('sb-test=renovada');
  });

  it('las páginas públicas no tocan la sesión', async () => {
    for (const path of ['/login', '/c/mi-clinica', '/administracion']) {
      expect((await visit(path)).cookies.get('sb-test')).toBeUndefined();
    }
  });

  it('sin sesión, el panel manda al login; /admin y la raíz deciden por sí mismas', async () => {
    state.session = false;
    expect((await visit('/dashboard')).headers.get('location')).toContain('/login');
    expect((await visit('/admin')).headers.get('location')).toBeNull();
    expect((await visit('/')).headers.get('location')).toBeNull();
  });

  it('el micrófono se permite en la aplicación, no en la página que se incrusta en otras webs', async () => {
    for (const path of ['/login', '/dashboard/inbox']) {
      expect((await visit(path)).headers.get('Permissions-Policy')).toContain('microphone=(self)');
    }
    expect((await visit('/c/mi-clinica')).headers.get('Permissions-Policy')).toContain('microphone=()');
  });
});
