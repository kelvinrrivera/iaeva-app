/**
 * E2E-M6 — El webhook ejecutaba el agente (LLM + herramientas + envío) dentro de la
 * respuesta a Meta: la latencia era la del modelo y, al saturarse, Meta reintentaba.
 * Ahora registra el evento (durable, reclamado con lease) y responde 200 al momento; el
 * procesamiento sigue con `after()` y, si la función muere, el cron lo recupera.
 *
 * E2E-M11 — El límite de 120/min por IP frenaba a Meta, que envía desde pocas IPs. Una
 * petición con firma válida se limita por número de WhatsApp; el límite por IP queda para
 * las que no traen firma válida.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHmac } from 'crypto';

const { pending, processInboundMessage, checkRateLimit, recordInboundEvent, completeInboundEvent, failInboundEvent } = vi.hoisted(() => ({
  pending: [] as Array<() => unknown>,
  processInboundMessage: vi.fn(),
  checkRateLimit: vi.fn(),
  recordInboundEvent: vi.fn(),
  completeInboundEvent: vi.fn(),
  failInboundEvent: vi.fn(),
}));

vi.mock('next/server', async (orig) => ({ ...(await orig() as any), after: (cb: () => unknown) => { pending.push(cb); } }));
vi.mock('@/lib/whatsapp/inbound-processor', () => ({ processInboundMessage }));
vi.mock('@/lib/messaging/inbox', () => ({ recordInboundEvent, completeInboundEvent, failInboundEvent }));
vi.mock('@/lib/database', () => ({ db: { shop: { findFirst: vi.fn(async () => ({ id: 'S1' })) } } }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit,
  extractIP: () => '31.13.0.1',
  rateLimitResponse: () => new Response('rate', { status: 429 }),
}));
vi.mock('@/lib/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const SECRET = 'TEST_APP_SECRET';
process.env.FACEBOOK_APP_SECRET = SECRET;

import { POST } from '@/app/api/whatsapp/webhook/route';

const payload = {
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: {
    metadata: { phone_number_id: 'P1', display_phone_number: '+1 809 555 0000' },
    messages: [{ from: '18099990000', id: 'wamid.1', timestamp: '1', type: 'text', text: { body: 'Hola' } }],
  } }] }],
};
const req = (body: unknown, sign = true) => {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (sign) headers['x-hub-signature-256'] = 'sha256=' + createHmac('sha256', SECRET).update(raw).digest('hex');
  return new Request('http://x/api/whatsapp/webhook', { method: 'POST', headers, body: raw }) as any;
};

describe('webhook — respuesta inmediata (M6)', () => {
  beforeEach(() => {
    pending.length = 0;
    processInboundMessage.mockReset();
    checkRateLimit.mockReset().mockResolvedValue({ success: true, remaining: 1 });
    recordInboundEvent.mockReset().mockResolvedValue({ duplicate: false, id: 'ev1' });
    completeInboundEvent.mockReset().mockResolvedValue(undefined);
    failInboundEvent.mockReset().mockResolvedValue(undefined);
  });

  it('responde 200 sin esperar al agente', async () => {
    processInboundMessage.mockImplementation(() => new Promise(() => {})); // nunca termina
    const res = await POST(req(payload));
    expect(res.status).toBe(200);
    expect(recordInboundEvent).toHaveBeenCalledTimes(1);
    expect(pending).toHaveLength(1);
  });

  it('el trabajo diferido procesa y cierra el evento', async () => {
    processInboundMessage.mockResolvedValue('replied');
    await POST(req(payload));
    await pending[0]();
    expect(processInboundMessage).toHaveBeenCalledWith(expect.anything(), 'S1');
    expect(completeInboundEvent).toHaveBeenCalledWith(expect.anything(), 'ev1');
  });

  it('si el agente falla, el evento queda para el cron', async () => {
    processInboundMessage.mockRejectedValue(new Error('llm caído'));
    await POST(req(payload));
    await pending[0]();
    expect(failInboundEvent).toHaveBeenCalledWith(expect.anything(), 'ev1', 'llm caído');
    expect(completeInboundEvent).not.toHaveBeenCalled();
  });

  it('un duplicado no programa trabajo', async () => {
    recordInboundEvent.mockResolvedValue({ duplicate: true });
    const res = await POST(req(payload));
    expect(res.status).toBe(200);
    expect(pending).toHaveLength(0);
  });
});

describe('webhook — varios mensajes en una entrega', () => {
  it('atiende todos, no solo el primero', async () => {
    pending.length = 0;
    processInboundMessage.mockReset().mockResolvedValue('sent');
    checkRateLimit.mockReset().mockResolvedValue({ success: true, remaining: 1 });
    recordInboundEvent.mockReset().mockImplementation(async (_db: any, e: any) => ({ duplicate: false, id: e.eventId }));
    const change = (from: string, ...ids: string[]) => ({ field: 'messages', value: {
      metadata: { phone_number_id: 'P1' }, contacts: [{ wa_id: from, profile: { name: from } }],
      messages: ids.map((id) => ({ from, id, type: 'text', text: { body: id } })),
    } });
    await POST(req({ object: 'whatsapp_business_account', entry: [
      { changes: [change('1', 'a', 'b'), change('2', 'c')] }, { changes: [change('3', 'd')] },
    ] }));
    for (const p of pending) await p();
    expect(processInboundMessage.mock.calls.map(([v]: any) => v.messages.map((m: any) => m.id))).toEqual([['a'], ['b'], ['c'], ['d']]);
  });
});

describe('webhook — límite de peticiones (M11)', () => {
  beforeEach(() => {
    pending.length = 0;
    checkRateLimit.mockReset().mockResolvedValue({ success: true, remaining: 1 });
    recordInboundEvent.mockReset().mockResolvedValue({ duplicate: false, id: 'ev1' });
  });

  it('una petición firmada se limita por número de WhatsApp, no por IP', async () => {
    await POST(req(payload));
    expect(checkRateLimit).toHaveBeenCalledWith('P1', 'webhookNumber');
    expect(checkRateLimit).not.toHaveBeenCalledWith('31.13.0.1', 'webhook');
  });

  it('una petición sin firma válida se limita por IP y recibe 401', async () => {
    const res = await POST(req(payload, false));
    expect(res.status).toBe(401);
    expect(checkRateLimit).toHaveBeenCalledWith('31.13.0.1', 'webhook');
  });

  it('superado el límite del número responde 429', async () => {
    checkRateLimit.mockResolvedValue({ success: false, remaining: 0 });
    const res = await POST(req(payload));
    expect(res.status).toBe(429);
    expect(recordInboundEvent).not.toHaveBeenCalled();
  });
});
