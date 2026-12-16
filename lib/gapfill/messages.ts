/**
 * Mensajes del llenado de huecos: la oferta al paciente y las respuestas a su «sí» o «no».
 *
 * ## Cómo sale la oferta
 *
 * - **Conversación abierta** (el paciente escribió en las últimas 24 h): mensaje con dos
 *   botones. El botón trae un identificador que garantiza la plataforma, así que no hay
 *   que adivinar a qué responde.
 * - **Conversación cerrada**: plantilla aprobada (`slot_advance_offer` o
 *   `waitlist_slot_offer`), que pide responder SÍ o NO. Sin plantilla aprobada no sale
 *   nada: fuera de ventana, el texto libre lo rechaza Meta y arriesga el número.
 *
 * Todo en la hora de la clínica: es a la que tiene que ir el paciente.
 */

import type { PrismaClient } from '@prisma/client';
import { sendInteractiveButtons, sendTemplateByPurpose, sendWhatsAppMessage, sanitizeUserText } from '@/lib/whatsapp/sender';
import { isWithinServiceWindow } from '@/lib/whatsapp/session-window';
import { recordAiReply } from '@/lib/inbox/ingest';
import { uses24hClock } from '@/lib/localization/datetime';
import { rememberForAgent } from '@/lib/whatsapp/agent/memory';

export interface ShopClock {
  timeZone: string;
  country: string;
}

export function fmtDay(at: Date, clock: ShopClock): string {
  return new Intl.DateTimeFormat(`es-${clock.country}`, { timeZone: clock.timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(at);
}

export function fmtTime(at: Date, clock: ShopClock): string {
  return new Intl.DateTimeFormat(`es-${clock.country}`, {
    timeZone: clock.timeZone, hour: 'numeric', minute: '2-digit', hour12: !uses24hClock(clock.country),
  }).format(at);
}

const firstName = (name: string) => sanitizeUserText(name, 60).split(/\s+/)[0] || 'qué tal';

export interface OfferText {
  kind: 'advance' | 'waitlist';
  shopName: string;
  clientName: string;
  serviceName: string;
  slotStart: Date;
  /** Cita actual (solo adelanto). */
  currentStart?: Date;
  ttlMinutes: number;
}

/** Variables de la plantilla, en el orden de su cuerpo (ver template-seeder). */
export function offerTemplateVariables(o: OfferText, clock: ShopClock): Record<string, string> {
  const name = firstName(o.clientName);
  const service = sanitizeUserText(o.serviceName, 60);
  if (o.kind === 'advance') {
    return {
      '1': name,
      '2': fmtDay(o.slotStart, clock),
      '3': fmtTime(o.slotStart, clock),
      '4': `${fmtDay(o.currentStart!, clock)} a las ${fmtTime(o.currentStart!, clock)}`,
      '5': String(o.ttlMinutes),
    };
  }
  return {
    '1': name,
    '2': service,
    '3': fmtDay(o.slotStart, clock),
    '4': fmtTime(o.slotStart, clock),
    '5': String(o.ttlMinutes),
  };
}

/** Texto de la oferta dentro de la conversación abierta (con botones). */
export function offerText(o: OfferText, clock: ShopClock): string {
  const name = firstName(o.clientName);
  const day = fmtDay(o.slotStart, clock);
  const time = fmtTime(o.slotStart, clock);
  if (o.kind === 'advance') {
    return `Hola, ${name}. Se ha liberado un horario el ${day} a las ${time}, antes de tu cita del ${fmtDay(o.currentStart!, clock)} a las ${fmtTime(o.currentStart!, clock)}. ¿Quieres adelantar tu cita? Te lo guardamos ${o.ttlMinutes} minutos. Si no, mantienes tu cita como está.`;
  }
  return `Hola, ${name}. Se ha liberado un horario para ${sanitizeUserText(o.serviceName, 60)} el ${day} a las ${time}. Estabas en nuestra lista de espera. ¿Lo quieres? Te lo guardamos ${o.ttlMinutes} minutos.`;
}

/**
 * Envía la oferta. Devuelve si salió; un fallo no lanza, para que el motor pase a la
 * siguiente persona.
 */
export async function sendOffer(
  db: PrismaClient,
  args: { shopId: string; phone: string; offerId: string; text: OfferText; clock: ShopClock; now: Date },
): Promise<{ sent: boolean; channel?: 'buttons' | 'template'; error?: string }> {
  const conversation = await db.whatsAppConversation.findUnique({
    where: { phoneNumber_shopId: { phoneNumber: args.phone, shopId: args.shopId } },
    select: { id: true },
  });
  const lastInbound = conversation
    ? await db.inboxMessage.findFirst({
        where: { shopId: args.shopId, conversationId: conversation.id, direction: 'inbound' },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      })
    : null;
  const open = isWithinServiceWindow({ now: args.now, lastInboundAt: lastInbound?.createdAt ?? null });

  try {
    if (open) {
      const body = offerText(args.text, args.clock);
      const r = await sendInteractiveButtons({
        to: args.phone,
        shopId: args.shopId,
        bodyText: body,
        buttons: args.text.kind === 'advance'
          ? [{ id: `gapfill:yes:${args.offerId}`, title: 'Sí, adelantar' }, { id: `gapfill:no:${args.offerId}`, title: 'No, mantener' }]
          : [{ id: `gapfill:yes:${args.offerId}`, title: 'Sí, lo quiero' }, { id: `gapfill:no:${args.offerId}`, title: 'No, gracias' }],
      });
      if (r.success && conversation) {
        await recordAiReply(db, { shopId: args.shopId, conversationId: conversation.id, body, providerMessageId: r.messageId ?? null });
      }
      if (r.success) await rememberForAgent(db, args.shopId, args.phone, body);
      return r.success ? { sent: true, channel: 'buttons' } : { sent: false, error: r.error };
    }

    const r = await sendTemplateByPurpose({
      shopId: args.shopId,
      to: args.phone,
      purpose: args.text.kind === 'advance' ? 'slot_advance_offer' : 'waitlist_slot_offer',
      variables: offerTemplateVariables(args.text, args.clock),
      fallbackText: offerText(args.text, args.clock),
      strictTemplate: true,
    });
    if (r.success && conversation) {
      await recordAiReply(db, { shopId: args.shopId, conversationId: conversation.id, body: offerText(args.text, args.clock), providerMessageId: r.messageId ?? null });
    }
    if (r.success) await rememberForAgent(db, args.shopId, args.phone, offerText(args.text, args.clock));
    return r.success ? { sent: true, channel: 'template' } : { sent: false, error: r.error };
  } catch (e) {
    return { sent: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Respuesta al paciente tras su «sí» o «no». Siempre dentro de ventana: acaba de escribir. */
export async function replyToPatient(db: PrismaClient, shopId: string, phone: string, body: string): Promise<void> {
  const r = await sendWhatsAppMessage({ to: phone, message: body, shopId });
  const conversation = await db.whatsAppConversation.findUnique({
    where: { phoneNumber_shopId: { phoneNumber: phone, shopId } },
    select: { id: true },
  });
  if (r.success && conversation) {
    await recordAiReply(db, { shopId, conversationId: conversation.id, body, providerMessageId: r.messageId ?? null });
  }
  if (r.success) await rememberForAgent(db, shopId, phone, body);
}
