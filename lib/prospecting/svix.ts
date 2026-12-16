/** Verificación de firmas de webhooks de Resend (formato Svix), con 5 min de tolerancia. */
import { createHmac, timingSafeEqual } from 'crypto';

const TOLERANCE_S = 5 * 60;

export function verifySvix(
  body: string,
  h: { id: string | null; timestamp: string | null; signature: string | null },
  secret: string,
  now = new Date(),
): boolean {
  if (!h.id || !h.timestamp || !h.signature || !secret) return false;
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts) || Math.abs(now.getTime() / 1000 - ts) > TOLERANCE_S) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = Buffer.from(createHmac('sha256', key).update(`${h.id}.${h.timestamp}.${body}`).digest('base64'));
  return h.signature.split(' ').some((part) => {
    const sig = Buffer.from(part.split(',')[1] ?? '');
    return sig.length === expected.length && timingSafeEqual(sig, expected);
  });
}
