import { timingSafeEqual } from 'crypto';

/** Mismo control que el resto de crons: `Authorization: Bearer <CRON_SECRET>`. */
export function verifyCronSecret(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get('authorization');
  if (!secret || !header) return false;
  const expected = `Bearer ${secret}`;
  return header.length === expected.length && timingSafeEqual(Buffer.from(header), Buffer.from(expected));
}
