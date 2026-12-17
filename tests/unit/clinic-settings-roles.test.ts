/**
 * E2E-H1 — Un profesional (o un paciente) podía desconectar el WhatsApp de la clínica y
 * reescribir la personalidad del asistente: las rutas solo pedían sesión.
 */
import { describe, it, expect, vi } from 'vitest';

const { seen } = vi.hoisted(() => ({ seen: [] as { route: string; roles: string[] | null }[] }));
let current = '';
vi.mock('@/lib/auth-middleware', () => ({
  withAuth: async () => { seen.push({ route: current, roles: null }); return new Response('{}', { status: 200 }); },
  withAuthAndRole: async (_h: unknown, _r: unknown, roles: string[]) => { seen.push({ route: current, roles }); return new Response('{}', { status: 403 }); },
}));
vi.mock('@/lib/database', () => ({ db: {} }));

describe('ajustes de clínica — solo dueño o líder', () => {
  it('DELETE /api/whatsapp/disconnect exige ORG_ADMIN', async () => {
    const { DELETE } = await import('@/app/api/whatsapp/disconnect/route');
    current = 'disconnect';
    await DELETE(new Request('http://x', { method: 'DELETE' }) as any);
    expect(seen.find((s) => s.route === 'disconnect')?.roles).toEqual(['ORG_ADMIN']);
  });

  it('POST /api/chatbot/config exige ORG_ADMIN o TEAM_LEADER', async () => {
    const { POST } = await import('@/app/api/chatbot/config/route');
    current = 'chatbot';
    await POST(new Request('http://x', { method: 'POST', body: '{}' }));
    expect(seen.find((s) => s.route === 'chatbot')?.roles).toEqual(['ORG_ADMIN', 'TEAM_LEADER']);
  });
});
