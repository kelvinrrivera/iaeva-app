/**
 * Los botones «WhatsApp» del panel abren la bandeja (`?tel=`), no WhatsApp. La bandeja
 * continúa la conversación del paciente o la crea, y dice qué se puede enviar.
 */
import { execSync } from 'node:child_process';
import { useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { inboxLink } from '@/lib/inbox/link';

const nav = vi.hoisted(() => ({ query: '', go: (_: string) => {}, replaced: [] as string[] }));
const router = vi.hoisted(() => ({
  push: (u: string) => nav.go(u),
  replace: (u: string) => { nav.replaced.push(u); nav.go(u); },
}));
vi.mock('next/navigation', () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(nav.query) }));
vi.mock('@/hooks/inbox/useConversationEvents', () => {
  const events: never[] = [];
  const connection = { state: 'live', label: '', offerRefetch: false };
  return { useConversationEvents: () => ({ events, connection, refetch: () => {}, refetchToken: 0 }) };
});

import InboxPage from '@/app/dashboard/inbox/page';

const TEMPLATE = 'Hola. Te escribimos desde la clínica.';
let inbound: string | null;
let openReply: { status: number; body: unknown };
let posts: { url: string; body: Record<string, unknown> }[];

function Host() {
  const [, tick] = useState(0);
  useLayoutEffect(() => { nav.go = (u) => { nav.query = u.split('?')[1] ?? ''; tick((n) => n + 1); }; }, []);
  return <InboxPage />;
}

beforeEach(() => {
  inbound = null;
  openReply = { status: 200, body: { id: 'c1' } };
  posts = [];
  nav.replaced = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (init?.method === 'POST') posts.push({ url, body: JSON.parse(String(init.body)) });
    if (url === '/api/inbox/conversations' && init?.method === 'POST') return json(openReply.body, openReply.status);
    if (url.startsWith('/api/inbox/conversations?')) return json({ conversations: [] });
    if (url.endsWith('/messages')) {
      return json({
        messages: inbound ? [{ id: 'm1', conversationId: 'c1', actorKind: 'patient', actorId: null, direction: 'inbound', body: 'Buenas', mediaType: null, hasMedia: false, deliveryStatus: null, failureReason: null, sentAt: null, deliveredAt: null, readAt: null, createdAt: inbound }] : [],
        nextCursor: null, hasMore: false,
      });
    }
    if (url.endsWith('/context')) {
      return json({ phoneNumber: '18095550404', clientId: 'p1', clientName: 'Eva Ruiz', whatsappName: null, email: null, clientSince: null, visits: 0, lastVisit: null, noShows: 0, preferredLocale: null, nextAppointment: null, openCases: [], assigneeName: null, assigneeId: null, controlMode: 'BOT', canReassign: true, team: [], followupTemplate: { status: 'APPROVED', text: TEMPLATE } });
    }
    return json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const open = async (query: string) => { nav.query = query; await act(async () => { render(<Host />); }); };

describe('abrir la bandeja desde un paciente', () => {
  it('sin mensajes suyos: abre la conversación y ofrece el mensaje aprobado para iniciarla', async () => {
    await open(inboxLink('+1 809-555-0404').split('?')[1]);
    const button = await screen.findByRole('button', { name: /Enviar para iniciar la conversación/ });
    expect(posts[0]).toEqual({ url: '/api/inbox/conversations', body: { phone: '+1 809-555-0404' } });
    expect(nav.replaced).toEqual(['/dashboard/inbox?c=c1']);
    expect(screen.getByText(/todavía no ha escrito a la clínica/)).toBeTruthy();
    // La lista no la trae, pero se ve con quién se habla.
    expect(screen.getAllByText('Eva Ruiz').length).toBeGreaterThan(0);
    expect((screen.getByRole('textbox', { name: 'Mensaje al paciente' }) as HTMLTextAreaElement).disabled).toBe(true);

    await act(async () => { fireEvent.click(button); });
    expect(posts.find((p) => p.url.endsWith('/c1/reply'))?.body.purpose).toBe('conversation_followup');
  });

  it('si escribió hace poco, se le contesta con texto libre', async () => {
    inbound = new Date(Date.now() - 3_600_000).toISOString();
    await open('tel=18095550404');
    const box = (await screen.findByRole('textbox', { name: 'Mensaje al paciente' })) as HTMLTextAreaElement;
    expect(box.disabled).toBe(false);
    expect(screen.getByText('Buenas')).toBeTruthy();
  });

  it('si escribió hace más de 24 h, se habla de retomar, no de iniciar', async () => {
    inbound = new Date(Date.now() - 3 * 86_400_000).toISOString();
    await open('tel=18095550404');
    expect(await screen.findByRole('button', { name: /Enviar para retomar la conversación/ })).toBeTruthy();
  });

  it('si no se puede abrir, lo dice y no se queda cargando', async () => {
    openReply = { status: 422, body: { error: 'INVALID_PHONE', detail: 'El teléfono de este paciente no es válido.' } };
    await open('tel=123');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('El teléfono de este paciente no es válido.'));
    expect(nav.replaced).toEqual(['/dashboard/inbox']);
  });

  it('ninguna pantalla del panel enlaza a WhatsApp con un paciente', () => {
    const found = execSync('grep -rlE "wa\\.me|(api|web)\\.whatsapp\\.com" app/dashboard components/calendar components/inbox components/waiting-room components/dashboard || true').toString().trim();
    expect(found).toBe('');
  });
});
