/**
 * Baja de mensajes comerciales por WhatsApp («BAJA», «STOP», «no me escribas más»).
 *
 * Retira solo el permiso de marketing: los mensajes de las citas que la persona tiene
 * (confirmaciones, recordatorios) siguen, porque son el servicio que pidió.
 */

import type { PrismaClient } from '@prisma/client';
import { revokeConsent } from './consent';
import { sendWhatsAppMessage } from '@/lib/whatsapp/sender';

const OPT_OUT = new Set([
  'baja', 'stop', 'darme de baja', 'dame de baja', 'quiero darme de baja', 'no me escribas mas',
  'no me escriban mas', 'no me envies mas mensajes', 'no me envien mas mensajes', 'no quiero mas mensajes',
  'no quiero recibir mas mensajes', 'no quiero recibir mensajes', 'no mas mensajes', 'deja de escribirme',
  'dejen de escribirme', 'cancelar suscripcion', 'unsubscribe',
]);

/** ¿Es una petición de baja? Estricta: el mensaje entero, sin tildes ni signos. Pura. */
export function isOptOut(text: string): boolean {
  const t = text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return OPT_OUT.has(t);
}

export async function handleOptOut(db: PrismaClient, args: { shopId: string; phone: string; text: string }): Promise<boolean> {
  if (!isOptOut(args.text)) return false;
  const client = await db.client.findUnique({
    where: { shopId_phoneNumber: { shopId: args.shopId, phoneNumber: args.phone } },
    select: { id: true },
  });
  if (client) {
    await revokeConsent(db, { shopId: args.shopId }, { clientId: client.id, purpose: 'marketing', channel: 'whatsapp', source: 'patient_reply' });
  }
  await sendWhatsAppMessage({
    to: args.phone,
    shopId: args.shopId,
    message: 'Hecho: no te enviaremos más avisos ni promociones. Seguirás recibiendo solo los mensajes de tus citas.',
  });
  return true;
}
