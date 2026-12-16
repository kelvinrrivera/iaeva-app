import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';
import { signUnsubscribe, verifyUnsubscribe } from '@/lib/prospecting/unsubscribe-token';
import { verifySvix } from '@/lib/prospecting/svix';

describe('token de baja', () => {
  const secret = 'secreto-de-prueba';
  it('ida y vuelta', () => {
    expect(verifyUnsubscribe(signUnsubscribe('cabc', secret), secret)).toBe('cabc');
  });
  it('rechaza un token alterado o con otro secreto', () => {
    const t = signUnsubscribe('cabc', secret);
    expect(verifyUnsubscribe(t.replace('cabc', 'cxyz'), secret)).toBeNull();
    expect(verifyUnsubscribe(t, 'otro')).toBeNull();
    expect(verifyUnsubscribe('basura', secret)).toBeNull();
  });
});

describe('verifySvix', () => {
  const key = Buffer.from('clave-de-webhook-de-prueba').toString('base64');
  const secret = `whsec_${key}`;
  const body = '{"type":"email.bounced"}';
  const ts = Math.floor(new Date('2026-12-20T15:00:00Z').getTime() / 1000).toString();
  const sig = createHmac('sha256', Buffer.from(key, 'base64')).update(`msg_1.${ts}.${body}`).digest('base64');
  const now = new Date('2026-12-20T15:01:00Z');

  it('acepta una firma válida', () => {
    expect(verifySvix(body, { id: 'msg_1', timestamp: ts, signature: `v1,${sig}` }, secret, now)).toBe(true);
  });
  it('rechaza cuerpo alterado, firma ajena o marca de tiempo vieja', () => {
    expect(verifySvix(body + ' ', { id: 'msg_1', timestamp: ts, signature: `v1,${sig}` }, secret, now)).toBe(false);
    expect(verifySvix(body, { id: 'msg_1', timestamp: ts, signature: 'v1,AAAA' }, secret, now)).toBe(false);
    expect(verifySvix(body, { id: 'msg_1', timestamp: ts, signature: `v1,${sig}` }, secret, new Date('2026-12-20T15:10:00Z'))).toBe(false);
  });
});
