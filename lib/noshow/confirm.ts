/**
 * Confirmación del día antes para las citas con riesgo de ausencia.
 *
 * En lugar del recordatorio de 24 h normal, a las citas con riesgo medio o alto se les
 * pide que confirmen. Quien confirma casi siempre viene; quien no contesta es a quien
 * recepción debe llamar, y la agenda lo marca.
 *
 * - Conversación abierta: botones «Confirmo» / «Necesito cambiarla».
 * - Conversación cerrada: plantilla `appointment_confirm_request` (pide responder SÍ).
 *   Sin plantilla aprobada no se envía nada y el recordatorio normal sigue su curso.
 */

import type { PrismaClient } from '@prisma/client';
import { sendInteractiveButtons, sendTemplateByPurpose, sanitizeUserText } from '@/lib/whatsapp/sender';
import { isWithinServiceWindow } from '@/lib/whatsapp/session-window';
import { recordAiReply } from '@/lib/inbox/ingest';
import { fmtDay, fmtTime, replyToPatient, type ShopClock } from '@/lib/gapfill/messages';
import { isWeakYes, parseOfferReply } from '@/lib/gapfill/policy';
import { pushAppointmentChange } from '@/lib/pms/push';
import { rememberForAgent } from '@/lib/whatsapp/agent/memory';

const firstName = (name: string) => sanitizeUserText(name, 60).split(/\s+/)[0] || 'qué tal';

export function confirmText(a: { clientName: string; serviceName: string; startTime: Date }, clock: ShopClock, shopName: string): string {
  return `Hola, ${firstName(a.clientName)}. Mañana tienes cita de ${sanitizeUserText(a.serviceName, 60)} en ${sanitizeUserText(shopName, 120)}, el ${fmtDay(a.startTime, clock)} a las ${fmtTime(a.startTime, clock)}. ¿Nos confirmas que vienes?`;
}

/** Payload de los botones: `confirm:yes:<id>` / `confirm:change:<id>`. */
export function parseConfirmPayload(payload: string | null | undefined): { action: 'yes' | 'change'; appointmentId: string } | null {
  const m = /^confirm:(yes|change):([A-Za-z0-9_-]{1,64})$/.exec(payload ?? '');
  return m ? { action: m[1] as 'yes' | 'change', appointmentId: m[2] } : null;
}

export async function sendConfirmationRequest(
  db: PrismaClient,
  args: { shopId: string; shopName: string; clock: ShopClock; appointment: { id: string; clientName: string; clientWhatsApp: string; serviceName: string; startTime: Date }; now: Date },
): Promise<boolean> {
  const a = args.appointment;
  const conversation = await db.whatsAppConversation.findUnique({
    where: { phoneNumber_shopId: { phoneNumber: a.clientWhatsApp, shopId: args.shopId } },
    select: { id: true },
  });
  const lastInbound = conversation
    ? await db.inboxMessage.findFirst({
        where: { shopId: args.shopId, conversationId: conversation.id, direction: 'inbound' },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      })
    : null;
  const body = confirmText(a, args.clock, args.shopName);

  try {
    let r: { success: boolean; messageId?: string | null };
    if (isWithinServiceWindow({ now: args.now, lastInboundAt: lastInbound?.createdAt ?? null })) {
      r = await sendInteractiveButtons({
        to: a.clientWhatsApp,
        shopId: args.shopId,
        bodyText: body,
        buttons: [
          { id: `confirm:yes:${a.id}`, title: 'Confirmo' },
          { id: `confirm:change:${a.id}`, title: 'Necesito cambiarla' },
        ],
      });
    } else {
      r = await sendTemplateByPurpose({
        shopId: args.shopId,
        to: a.clientWhatsApp,
        purpose: 'appointment_confirm_request',
        variables: {
          '1': firstName(a.clientName),
          '2': sanitizeUserText(a.serviceName, 60),
          '3': fmtTime(a.startTime, args.clock),
        },
        fallbackText: body,
        strictTemplate: true,
      });
    }
    if (!r.success) return false;
    await db.appointment.update({ where: { id: a.id }, data: { confirmationRequestedAt: args.now } });
    await rememberForAgent(db, args.shopId, a.clientWhatsApp, body);
    if (conversation) {
      await recordAiReply(db, { shopId: args.shopId, conversationId: conversation.id, body, providerMessageId: r.messageId ?? null });
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Atiende la respuesta a una petición de confirmación. `true` si la atendió.
 * «Necesito cambiarla» o un «no» siguen hacia el asistente, que sabe reprogramar.
 */
export async function handleConfirmationReply(
  db: PrismaClient,
  args: { shopId: string; phone: string; text: string; payload?: string | null },
  now = new Date(),
): Promise<boolean> {
  const button = parseConfirmPayload(args.payload);
  if (button?.action === 'change') return false;
  if (!button && parseOfferReply(args.text) !== 'yes') return false;

  const appt = await db.appointment.findFirst({
    where: {
      shopId: args.shopId,
      clientWhatsApp: args.phone,
      status: { in: ['SCHEDULED', 'CONFIRMED'] },
      startTime: { gt: now },
      patientConfirmedAt: null,
      ...(button
        ? { id: button.appointmentId }
        : { confirmationRequestedAt: { gt: new Date(now.getTime() - 30 * 3_600_000) } }),
    },
    orderBy: { startTime: 'asc' },
    select: { id: true, clientName: true, startTime: true, confirmationRequestedAt: true },
  });
  if (!appt) return false;
  // Un «ok» suelto horas después probablemente contesta a otra cosa.
  if (!button && isWeakYes(args.text) && appt.confirmationRequestedAt
    && now.getTime() - appt.confirmationRequestedAt.getTime() > 6 * 3_600_000) return false;

  await db.appointment.update({ where: { id: appt.id }, data: { patientConfirmedAt: now, status: 'CONFIRMED' } });
  const shop = await db.shop.findUnique({ where: { id: args.shopId }, select: { timezone: true, country: true } });
  const clock = { timeZone: shop?.timezone ?? 'America/Santo_Domingo', country: shop?.country ?? 'DO' };
  await replyToPatient(db, args.shopId, args.phone,
    `Gracias, ${firstName(appt.clientName)}. Te esperamos el ${fmtDay(appt.startTime, clock)} a las ${fmtTime(appt.startTime, clock)}.`);
  await pushAppointmentChange(db, appt.id);
  return true;
}
