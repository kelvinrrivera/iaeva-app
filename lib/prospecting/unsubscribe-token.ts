/** Token de baja firmado: `<clinicId>.<hmac>`. Sin caducidad: una baja vale para siempre. */
import { createHmac, timingSafeEqual } from 'crypto';

function mac(clinicId: string, secret: string): string {
  return createHmac('sha256', secret).update(`unsubscribe:${clinicId}`).digest('base64url');
}

export function signUnsubscribe(clinicId: string, secret = process.env.PROSPECTING_SECRET ?? ''): string {
  if (!secret) throw new Error('PROSPECTING_SECRET no configurado');
  return `${clinicId}.${mac(clinicId, secret)}`;
}

export function verifyUnsubscribe(token: string, secret = process.env.PROSPECTING_SECRET ?? ''): string | null {
  const dot = token.lastIndexOf('.');
  if (!secret || dot <= 0) return null;
  const id = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(mac(id, secret));
  return given.length === expected.length && timingSafeEqual(given, expected) ? id : null;
}
