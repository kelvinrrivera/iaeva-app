/**
 * Revisión de seguridad 2026-12-22, M1: cualquier miembro podía reescribir el horario de
 * cualquier profesional de la clínica. Un PROFESSIONAL solo cambia el suyo; los
 * responsables, el de cualquiera.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { state } = vi.hoisted(() => ({
  state: { user: { id: 'u1', role: 'PROFESSIONAL', shopId: 's1' } as Record<string, unknown> },
}));

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (h: (u: unknown) => Promise<Response>) => h(state.user),
}));

const findFirst = vi.fn();
const transaction = vi.fn().mockResolvedValue(undefined);
vi.mock('@/lib/database', () => ({
  // La cuenta u1 está enlazada a p1 en la agenda.
  db: { professional: { findFirst: (...a: unknown[]) => findFirst(...a), findMany: async (q: { where: { userId?: string } }) => (q.where.userId === 'u1' ? [{ id: 'p1' }] : []) }, $transaction: (...a: unknown[]) => transaction(...a) },
}));

import { POST } from '@/app/api/availability/settings/route';

function save(professionalId: string) {
  return POST(
    new Request('http://x/api/availability/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ professionalId, schedules: [] }),
    }),
  );
}

describe('POST /api/availability/settings', () => {
  beforeEach(() => {
    findFirst.mockReset();
    transaction.mockClear();
  });

  it('un profesional no puede cambiar el horario de otro', async () => {
    state.user = { id: 'u1', role: 'PROFESSIONAL', shopId: 's1' };
    findFirst.mockResolvedValue({ id: 'p2', shopId: 's1', userId: 'u2' });
    const res = await save('p2');
    expect(res.status).toBe(403);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('un profesional sí puede cambiar el suyo', async () => {
    state.user = { id: 'u1', role: 'PROFESSIONAL', shopId: 's1' };
    findFirst.mockResolvedValue({ id: 'p1', shopId: 's1', userId: 'u1' });
    const res = await save('p1');
    expect(res.status).toBe(200);
    expect(transaction).toHaveBeenCalled();
  });

  it('un responsable puede cambiar el de cualquiera', async () => {
    state.user = { id: 'u9', role: 'TEAM_LEADER', shopId: 's1' };
    findFirst.mockResolvedValue({ id: 'p2', shopId: 's1', userId: 'u2' });
    const res = await save('p2');
    expect(res.status).toBe(200);
  });
});
