import { describe, it, expect, beforeEach, vi } from 'vitest';

// E2E-M6: el webhook responde y procesa con after(); aquí se ejecuta y se espera.
const deferred: Promise<unknown>[] = [];
vi.mock('next/server', async (orig) => ({ ...(await orig() as any), after: (cb: () => unknown) => { deferred.push(Promise.resolve().then(cb)); } }));
const flushAfter = async () => { while (deferred.length) await deferred.shift(); };

vi.mock('@/lib/database', () => ({
  db: {
    shop: { findFirst: vi.fn(), findUniqueOrThrow: vi.fn() },
    // DEF-009: la ruta deduplica por evento antes de procesar.
    inboundEvent: {
      create: vi.fn(), findFirstOrThrow: vi.fn(),
      // T15: la ruta cierra el evento (completado o fallido) al terminar.
      update: vi.fn(), findUniqueOrThrow: vi.fn(),
    },
    whatsAppConversation: { findUnique: vi.fn(), upsert: vi.fn() },
  },
}));
vi.mock('@/lib/whatsapp/chatbot-handler', () => ({
  handleMessage: vi.fn().mockResolvedValue({ message: 'reply' }),
}));
vi.mock('@/lib/whatsapp/voice-transcriber', () => ({
  transcribeMetaVoiceNote: vi.fn(),
}));
vi.mock('@/lib/whatsapp/sender', () => ({
  sendWhatsAppMessage: vi.fn().mockResolvedValue({ success: true }),
  sendInteractiveButtons: vi.fn().mockResolvedValue({ success: true }),
  sendInteractiveList: vi.fn().mockResolvedValue({ success: true }),
  sendTypingIndicator: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/whatsapp/bot-control', () => ({
  shouldBotRespond: vi.fn().mockResolvedValue({ allowed: true }),
  markHumanTakeover: vi.fn().mockResolvedValue(undefined),
  detectsHumanRequest: vi.fn().mockReturnValue(false),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ success: true }),
  extractIP: vi.fn().mockReturnValue('1.1.1.1'),
  rateLimitResponse: vi.fn(() => new Response('rate', { status: 429 })),
}));
vi.mock('@/lib/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const APP_SECRET = 'TEST_APP_SECRET';
process.env.FACEBOOK_APP_SECRET = APP_SECRET;
process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'verify';

import { POST } from '@/app/api/whatsapp/webhook/route';
import { db } from '@/lib/database';
import * as botControl from '@/lib/whatsapp/bot-control';
import * as chatbot from '@/lib/whatsapp/chatbot-handler';
import { createHmac } from 'crypto';

function signedRequest(body: any) {
  const raw = JSON.stringify(body);
  const sig = 'sha256=' + createHmac('sha256', APP_SECRET).update(raw).digest('hex');
  return new Request('http://x/api/whatsapp/webhook', {
    method: 'POST',
    headers: { 'x-hub-signature-256': sig, 'content-type': 'application/json' },
    body: raw,
  });
}

const baseShop = {
  id: 'S1', metaPhoneNumberId: 'P1',
  whatsappPhoneNumber: '18095550000', phoneNumber: null, memberships: [],
};

describe('webhook POST', () => {
  beforeEach(() => {
    vi.mocked(db.shop.findFirst).mockReset().mockResolvedValue(baseShop as any);
    // DEF-009: la ruta reutiliza el shop resuelto al deduplicar, y registra el evento
    // entrante antes de procesar. `create` con éxito = evento nuevo, no duplicado.
    vi.mocked(db.shop.findUniqueOrThrow).mockReset().mockResolvedValue(baseShop as any);
    vi.mocked(db.inboundEvent.create).mockReset()
      .mockResolvedValue({ id: 'evt_1', status: 'pending' } as any);
    vi.mocked(db.inboundEvent.update).mockReset().mockResolvedValue({} as any);
    vi.mocked(db.inboundEvent.findUniqueOrThrow).mockReset()
      .mockResolvedValue({ attempts: 1 } as any);
    vi.mocked(db.whatsAppConversation.findUnique).mockReset().mockResolvedValue(null);
    vi.mocked(botControl.markHumanTakeover).mockReset().mockResolvedValue(undefined);
    vi.mocked(botControl.shouldBotRespond).mockReset().mockResolvedValue({ allowed: true });
    vi.mocked(botControl.detectsHumanRequest).mockReset().mockReturnValue(false);
    vi.mocked(chatbot.handleMessage).mockReset().mockResolvedValue({ message: 'reply' } as any);
  });

  it('processes incoming text messages via chatbot', async () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: 'P1', display_phone_number: '+1 809 555 0000' },
            contacts: [{ profile: { name: 'Cliente' }, wa_id: '18099990000' }],
            messages: [{
              from: '18099990000', id: 'wamid.123', timestamp: '1', type: 'text',
              text: { body: 'Hola' },
            }],
          },
        }],
      }],
    };
    const res = await POST(signedRequest(payload) as any);
    await flushAfter();
    expect(res.status).toBe(200);
    expect(chatbot.handleMessage).toHaveBeenCalled();
    expect(botControl.markHumanTakeover).not.toHaveBeenCalled();
  });

  it('el primer mensaje de un paciente nuevo crea la conversación y entra en la bandeja', async () => {
    vi.mocked(db.whatsAppConversation.upsert).mockReset()
      .mockResolvedValue({ id: 'conv-nueva', closedAutoReplySentAt: null } as any);
    const ingest = await import('@/lib/inbox/ingest');
    const spy = vi.spyOn(ingest, 'recordInboundMessage').mockResolvedValue({} as any);
    const payload = {
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: 'P1', display_phone_number: '+1 809 555 0000' },
        contacts: [{ profile: { name: 'Nueva' }, wa_id: '18097770000' }],
        messages: [{ from: '18097770000', id: 'wamid.nuevo', timestamp: '1', type: 'text', text: { body: 'Hola' } }],
      } }] }],
    };
    const res = await POST(signedRequest(payload) as any);
    await flushAfter();
    expect(res.status).toBe(200);
    expect(db.whatsAppConversation.upsert).toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ conversationId: 'conv-nueva', body: 'Hola' }));
    spy.mockRestore();
  });

  it('detects smb_message_echoes and marks takeover with echo.to', async () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          field: 'smb_message_echoes',
          value: {
            metadata: { phone_number_id: 'P1', display_phone_number: '+1 809 555 0000' },
            message_echoes: [{
              from: '18095550000', to: '18099990000',
              id: 'wamid.echo', timestamp: '1', type: 'text',
              text: { body: 'Manual reply from owner' },
            }],
          },
        }],
      }],
    };
    const res = await POST(signedRequest(payload) as any);
    await flushAfter();
    expect(res.status).toBe(200);
    expect(chatbot.handleMessage).not.toHaveBeenCalled();
    expect(botControl.markHumanTakeover).toHaveBeenCalledWith('S1', '18099990000', 'manual_reply');
  });

  it('marks takeover for every echo when N echoes present', async () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          field: 'smb_message_echoes',
          value: {
            metadata: { phone_number_id: 'P1', display_phone_number: '+1 809 555 0000' },
            message_echoes: [
              { from: '18095550000', to: '18099990001', id: 'e1', timestamp: '1', type: 'text', text: { body: 'a' } },
              { from: '18095550000', to: '18099990002', id: 'e2', timestamp: '2', type: 'text', text: { body: 'b' } },
            ],
          },
        }],
      }],
    };
    await POST(signedRequest(payload) as any);
    await flushAfter();
    expect(botControl.markHumanTakeover).toHaveBeenCalledTimes(2);
    expect(botControl.markHumanTakeover).toHaveBeenNthCalledWith(1, 'S1', '18099990001', 'manual_reply');
    expect(botControl.markHumanTakeover).toHaveBeenNthCalledWith(2, 'S1', '18099990002', 'manual_reply');
  });

  it('ignores status updates without processing', async () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: 'P1' },
            statuses: [{ id: 's1', status: 'delivered' }],
          },
        }],
      }],
    };
    const res = await POST(signedRequest(payload) as any);
    await flushAfter();
    expect(res.status).toBe(200);
    expect(chatbot.handleMessage).not.toHaveBeenCalled();
    expect(botControl.markHumanTakeover).not.toHaveBeenCalled();
  });

  it('rejects payload with invalid HMAC signature', async () => {
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
    const req = new Request('http://x/api/whatsapp/webhook', {
      method: 'POST',
      headers: { 'x-hub-signature-256': 'sha256=invalid', 'content-type': 'application/json' },
      body: raw,
    });
    const res = await POST(req as any);
    await flushAfter();
    expect(res.status).toBe(401);
  });

  it('returns 200 silently when shop not found', async () => {
    vi.mocked(db.shop.findFirst).mockResolvedValue(null);
    const payload = {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: 'UNKNOWN' },
            contacts: [{ profile: { name: 'X' }, wa_id: '1' }],
            messages: [{ from: '1', id: 'a', timestamp: '1', type: 'text', text: { body: 'hi' } }],
          },
        }],
      }],
    };
    const res = await POST(signedRequest(payload) as any);
    await flushAfter();
    expect(res.status).toBe(200);
    expect(chatbot.handleMessage).not.toHaveBeenCalled();
  });
  // ── T15: el evento se cierra siempre ────────────────────────────────────────
  const textPayload = () => ({
    object: 'whatsapp_business_account',
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: 'P1', display_phone_number: '+1 809 555 0000' },
          contacts: [{ profile: { name: 'Cliente' }, wa_id: '18099990000' }],
          messages: [{
            from: '18099990000', id: 'wamid.T15', timestamp: '1', type: 'text',
            text: { body: 'Hola' },
          }],
        },
      }],
    }],
  });

  it('registra el evento reclamado por el webhook y con su contenido', async () => {
    await POST(signedRequest(textPayload()) as any);
    await flushAfter();
    const data = vi.mocked(db.inboundEvent.create).mock.calls[0][0].data as any;
    expect(data.status).toBe('leased');
    expect(data.leaseOwner).toBe('webhook');
    expect(data.payload.messages[0].id).toBe('wamid.T15');
  });

  it('al responder, marca el evento como procesado y borra su contenido', async () => {
    await POST(signedRequest(textPayload()) as any);
    await flushAfter();
    const update = vi.mocked(db.inboundEvent.update).mock.calls.at(-1)![0] as any;
    expect(update.where).toEqual({ id: 'evt_1' });
    expect(update.data.status).toBe('processed');
    expect(update.data.payload).toBeDefined();
  });

  it('si el procesamiento lanza, deja el evento para reintento y responde 200', async () => {
    // Un 500 solo provocaría un reintento de Meta, que se descartaría por duplicado: el
    // reintento real lo hace el cron con el contenido guardado.
    vi.mocked(db.shop.findUniqueOrThrow).mockRejectedValueOnce(new Error('base caída'));

    const res = await POST(signedRequest(textPayload()) as any);
    await flushAfter();
    expect(res.status).toBe(200);

    const update = vi.mocked(db.inboundEvent.update).mock.calls.at(-1)![0] as any;
    expect(update.data.status).toBe('pending');
    expect(update.data.lastError).toContain('base caída');
  });

  it('un duplicado no vuelve a cerrar ni a procesar el evento', async () => {
    vi.mocked(db.inboundEvent.create).mockRejectedValueOnce({ code: 'P2002' });
    vi.mocked(db.inboundEvent.findFirstOrThrow)
      .mockResolvedValueOnce({ id: 'evt_1', status: 'processed' } as any);

    await POST(signedRequest(textPayload()) as any);
    await flushAfter();
    expect(chatbot.handleMessage).not.toHaveBeenCalled();
    expect(db.inboundEvent.update).not.toHaveBeenCalled();
  });
});
