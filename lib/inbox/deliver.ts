import { prisma } from '@/lib/db';
import { dispatchOutbox } from '@/lib/messaging/dispatcher';
import { whatsappTransport } from '@/lib/messaging/whatsapp-transport';

/**
 * Envía ya lo que acaba de escribir una persona. El cron pasa cada 5 minutos: queda de
 * respaldo si esto se interrumpe, pero un paciente no puede esperar ese rato en un chat.
 */
export async function deliverReply(shopId: string, outboxId: string): Promise<void> {
  try {
    await dispatchOutbox(prisma, {
      workerId: `inbox:${outboxId}`, shopId, messageId: outboxId, limit: 1, transport: whatsappTransport,
    });
  } catch (e) {
    console.error('[inbox/deliver] Queda para el cron', { outboxId, error: e instanceof Error ? e.message : String(e) });
  }
}
