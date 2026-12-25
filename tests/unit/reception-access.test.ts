/**
 * Recepción trabaja con una lista cerrada de rutas. Esta prueba recorre TODAS las rutas de
 * la app: una nueva queda cerrada, y abrirla exige añadirla aquí a propósito.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { receptionAppointment, maySeeScreen, receptionMayCall } from '@/lib/auth/reception-access';

const root = resolve(__dirname, '../..');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name === 'route.ts' ? [join(dir, e.name)] : []));

const ALLOWED = [
  'GET /api/appointments', 'POST /api/appointments', 'PATCH /api/appointments/x',
  'GET /api/clients', 'POST /api/clients', 'GET /api/clients/x', 'PATCH /api/clients/x',
  'GET /api/clients/x/consent', 'POST /api/clients/x/consent',
  'GET /api/waiting-room', 'GET /api/services', 'GET /api/shop',
  'GET /api/chatbot/slots-optimized', 'GET /api/availability/slots', 'GET /api/memberships/assignments',
  'GET /api/inbox/conversations', 'POST /api/inbox/conversations', 'GET /api/inbox/conversations/x/context',
  'GET /api/inbox/conversations/x/draft', 'POST /api/inbox/conversations/x/draft',
  'GET /api/inbox/conversations/x/messages', 'POST /api/inbox/conversations/x/messages',
  'GET /api/inbox/conversations/x/messages/x/media',
  'GET /api/inbox/conversations/x/notes', 'POST /api/inbox/conversations/x/notes',
  'POST /api/inbox/conversations/x/assignment', 'POST /api/inbox/conversations/x/reply',
  'GET /api/whatsapp/conversations/x/control', 'POST /api/whatsapp/conversations/x/control',
  'GET /api/waitlist', 'POST /api/waitlist', 'POST /api/slot-offers/x/accept',
  'POST /api/team/invitations/accept',
];

describe('rutas de recepción', () => {
  it('son exactamente las de la lista (y las de su propia sesión)', () => {
    const open = files(join(root, 'app/api')).flatMap((f) => {
      const path = `/${relative(join(root, 'app'), f)}`.replace('/route.ts', '').replace(/\[[^\]]+\]/g, 'x');
      const methods = [...readFileSync(f, 'utf8').matchAll(/export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
      return methods.filter((method) => receptionMayCall({ method, url: `https://app.test${path}` })).map((m) => `${m} ${path}`);
    });
    expect(open.filter((r) => !r.includes('/api/auth/')).sort()).toEqual([...ALLOWED].sort());
  });

  it('sin URL, falla cerrado', () => {
    expect(receptionMayCall(undefined)).toBe(false);
    expect(receptionMayCall({ method: 'GET' })).toBe(false);
  });

  it.each(['RECEPTIONIST', 'PROFESSIONAL'])('%s no abre pantallas de gestión ni del asistente', (role) => {
    for (const p of ['calendar', 'sala-de-espera', 'inbox', 'clients', 'clients/abc', 'profile']) expect(maySeeScreen(role, `/dashboard/${p}`)).toBe(true);
    for (const p of ['', '/finance', '/settings', '/team', '/clients/importar', '/chatbot', '/knowledge', '/channel', '/analytics', '/billing']) {
      expect(maySeeScreen(role, `/dashboard${p}`)).toBe(false);
      expect(maySeeScreen('TEAM_LEADER', `/dashboard${p}`)).toBe(true);
    }
  });

  it('el horario propio es del profesional, no de recepción', () => {
    expect(maySeeScreen('PROFESSIONAL', '/dashboard/availability')).toBe(true);
    expect(maySeeScreen('RECEPTIONIST', '/dashboard/availability')).toBe(false);
  });

  it('una cita no arrastra las notas ni la deuda del paciente', () => {
    const a = receptionAppointment({ id: 'a', client: { id: 'c', name: 'Ana', notes: 'VIH', debtAmountMinor: 5 }, professional: { id: 'p', name: 'Dra. Gil', email: 'x' } });
    expect(JSON.stringify(a)).not.toMatch(/VIH|debt|email":"x/);
  });
});
