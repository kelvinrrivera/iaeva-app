/**
 * Procesa un mensaje entrante de WhatsApp (Meta): del texto o la nota de voz a la respuesta.
 *
 * Vivía dentro del webhook. Se extrajo (T15) para que el cron `process-inbox` pueda
 * reprocesar un mensaje cuya petición original murió a mitad: antes el evento quedaba
 * registrado como visto y el reintento de Meta se descartaba por duplicado, así que el
 * mensaje se perdía sin que nadie lo supiera.
 *
 * No deduplica ni marca el evento: eso lo hace quien llama, con `lib/messaging/inbox.ts`.
 * Una excepción significa «reintentar»; los desenlaces devueltos son resultados finales.
 */

import { hasServiceAccess } from '@/lib/billing/access';
import { db } from '@/lib/database';
import { handleMessage } from '@/lib/whatsapp/chatbot-handler';
import { transcribeMetaVoiceNote } from '@/lib/whatsapp/voice-transcriber';
import { requiresWrittenConfirmation, confirmationPrompt } from '@/lib/audio/policy';
import { log } from '@/lib/logger';

export type InboundOutcome =
  | 'no_text'
  | 'awaiting_voice_confirmation'
  | 'escalated'
  | 'silenced'
  | 'no_reply'
  | 'send_failed'
  | 'sent'
  /** Respuesta a una oferta de hueco (llenado de huecos): la atiende el motor, no el agente. */
  | 'gapfill_reply'
  /** «Sí» a la petición de confirmación del día antes. */
  | 'confirmation_reply'
  /** Mensaje del dueño, atendido por el asistente de gestión. */
  | 'owner_assistant'
  /** «BAJA»: se retiró el permiso de marketing. */
  | 'opt_out';

/** Mask phone number for logging: +1809****567 */
function maskPhone(phone: string): string {
  if (!phone || phone.length < 6) return '***';
  return phone.slice(0, 4) + '****' + phone.slice(-3);
}

/**
 * Translate an interactive reply (button/list) into a natural-language hint
 * the LLM can interpret unambiguously. The user saw `title`; we pass that
 * along with the structured id so the agent knows EXACTLY what was chosen.
 */
export function describeInteractiveSelection(id: string, title: string): string {
  const cleanTitle = title.trim();
  if (id.startsWith('service:')) {
    const serviceId = id.slice('service:'.length);
    return `[ACCIÓN DEL CLIENTE] Eligió el servicio "${cleanTitle}" (serviceId=${serviceId}).`;
  }
  if (id.startsWith('slot:')) {
    const time = id.slice('slot:'.length); // HH:mm 24h (interno)
    // Le decimos al LLM ambos formatos: el 24h preciso para sus tools y el
    // 12h que vio el cliente (para que pueda repetirlo igual al confirmar).
    const [hStr, mStr] = time.split(':');
    let h = parseInt(hStr, 10);
    const m = parseInt(mStr, 10);
    const period = h >= 12 ? 'PM' : 'AM';
    if (h === 0) h = 12;
    else if (h > 12) h -= 12;
    const time12 = `${h}:${String(m).padStart(2, '0')} ${period}`;
    return `[ACCIÓN DEL CLIENTE] Eligió el horario ${time12} (${time} en 24h).`;
  }
  if (id.startsWith('professional:')) {
    const professionalId = id.slice('professional:'.length);
    return `[ACCIÓN DEL CLIENTE] Eligió al profesional "${cleanTitle}" (professionalId=${professionalId}).`;
  }
  if (id === 'confirm:yes') {
    return '[ACCIÓN DEL CLIENTE] Tocó ✅ Confirmar — autoriza crear la cita ahora.';
  }
  if (id === 'confirm:no') {
    return '[ACCIÓN DEL CLIENTE] Tocó ❌ Cancelar — no quiere crear la cita.';
  }
  if (id === 'confirm:change') {
    return '[ACCIÓN DEL CLIENTE] Tocó ✏️ Cambiar hora — quiere ver otros horarios.';
  }
  if (id.startsWith('appt:cancel:')) {
    return `[ACCIÓN DEL CLIENTE] Pidió cancelar la cita ${id.slice('appt:cancel:'.length)}.`;
  }
  if (id.startsWith('appt:reschedule:')) {
    return `[ACCIÓN DEL CLIENTE] Pidió reagendar la cita ${id.slice('appt:reschedule:'.length)}.`;
  }
  return cleanTitle || id;
}

/**
 * @param value   `value` del cambio de Meta, tal como llegó al webhook.
 * @param shopId  Clínica ya resuelta por el webhook (la misma que entra en la clave de
 *                deduplicación, para que no puedan divergir dos criterios).
 * @param opts.recovered  El mensaje lo reprocesa el cron, no la petición original: no se
 *                envía el indicador de «escribiendo», que llegaría minutos tarde.
 */
export async function processInboundMessage(
  value: any,
  shopId: string,
  opts: { recovered?: boolean } = {},
): Promise<InboundOutcome> {
  const message = value.messages[0];
  const from = message.from;
  const contactName = value.contacts?.[0]?.profile?.name || 'Cliente';

  // Extract text from text messages or transcribe voice notes
  let messageText = message.text?.body || null;

  // Interactive replies: client tapped a button or selected from a list.
  // We translate the structured `id` payload into a natural-language hint for
  // the LLM, so it has unambiguous context about what the client just chose
  // (the title is what the user actually saw and tapped).
  // DEF-019 / AI-01: la procedencia del evento se conserva.
  //
  // Antes, una pulsación de botón se aplanaba a texto («[ACCIÓN DEL CLIENTE] … serviceId=X»)
  // y el agente lo reconocía con una expresión regular sobre el mensaje. Como el paciente
  // puede ESCRIBIR ese mismo texto, podía marcar como confirmado un servicio que nunca
  // eligió — incluido uno de otra clínica.
  //
  // `verifiedPayloadId` solo se rellena desde `interactive.*_reply`, que garantiza la
  // plataforma. El texto descriptivo se sigue pasando al modelo para que tenga contexto,
  // pero **no** es lo que autoriza la acción.
  let verifiedPayloadId: string | null = null;

  if (!messageText && message.type === 'interactive') {
    const interactive = message.interactive;
    if (interactive?.type === 'button_reply' && interactive.button_reply?.id) {
      const rawId = interactive.button_reply.id;
      const title = interactive.button_reply.title || '';
      verifiedPayloadId = rawId;
      messageText = describeInteractiveSelection(rawId, title);
      log.info('[Meta] Interactive button tap', { from: maskPhone(from), id: rawId });
    } else if (interactive?.type === 'list_reply' && interactive.list_reply?.id) {
      const rawId = interactive.list_reply.id;
      const title = interactive.list_reply.title || '';
      verifiedPayloadId = rawId;
      messageText = describeInteractiveSelection(rawId, title);
      log.info('[Meta] Interactive list selection', { from: maskPhone(from), id: rawId });
    }
  }

  // Botón de respuesta rápida de una plantilla (fuera de la ventana de 24 h). Meta lo
  // envía como `type: 'button'` con el texto del botón; se trata como texto escrito.
  if (!messageText && message.type === 'button' && typeof message.button?.text === 'string') {
    messageText = message.button.text;
  }

  let voiceNeedsConfirmation = false;

  if (!messageText && message.type === 'audio' && message.audio?.id) {
    try {
      log.info('[Meta] Voice note received — transcribing', { from: maskPhone(from) });
      messageText = await transcribeMetaVoiceNote(message.audio.id);
      if (messageText) {
        // DEF-035: aquí se registraban 80 caracteres de la transcripción. Es el mismo
        // defecto que DEF-006 corrigió en el transcriptor, reaparecido en el webhook: una
        // nota de voz a una clínica suele explicar el motivo de consulta, así que su
        // contenido es un dato de salud. Solo la longitud.
        log.info('[Meta] Voice note transcribed', { chars: messageText.length });

        // T26: los datos cuya mala transcripción cambia la acción se confirman por
        // escrito. «No canceles mi cita» mal entendido se convierte en «cancela mi cita»,
        // y el resultado suena perfectamente correcto.
        if (requiresWrittenConfirmation({ text: messageText, confidence: null })) {
          voiceNeedsConfirmation = true;
        }
      }
    } catch (transcribeErr: any) {
      log.error('[Meta] Voice transcription failed', { error: transcribeErr?.message, from: maskPhone(from) });
    }
  }

  log.info('[Meta] Received message', { from: maskPhone(from), type: message.type });

  if (!messageText) {
    return 'no_text';
  }

  // El shop ya se resolvió arriba para deduplicar; se reutiliza en lugar de repetir la
  // consulta, para que no puedan divergir dos criterios de resolución.
  const shop = await db.shop.findUniqueOrThrow({
    where: { id: shopId },
    include: { memberships: true },
  });

  // T26: una nota de voz con datos críticos se confirma ANTES de llegar al agente.
  //
  // Se responde repitiendo lo transcrito y se corta aquí: el agente no ve el mensaje, así
  // que no puede reservar ni cancelar sobre una transcripción dudosa. La respuesta del
  // paciente entra como texto normal en el siguiente turno, que es la vía fiable.
  // Sin suscripción válida no se responde nada por iniciativa propia (lib/billing/access.ts).
  // La baja de mensajes y las respuestas a confirmaciones ya enviadas sí se procesan: son
  // derechos del paciente y citas que existen.
  const serviced = hasServiceAccess(shop);

  if (voiceNeedsConfirmation && serviced) {
    const { sendWhatsAppMessage } = await import('@/lib/whatsapp/sender');
    await sendWhatsAppMessage({
      to: from,
      message: confirmationPrompt(messageText),
      shopId: shop.id,
    });
    return 'awaiting_voice_confirmation';
  }

  log.info('[Meta] Processing for shop', { shopId: shop.id, from: maskPhone(from) });

  // Fire-and-forget: show "✓✓ leído" + "escribiendo..." while we generate the reply.
  // Meta auto-clears the indicator when our actual response is sent (or after 25s).
  if (message.id && !opts.recovered) {
    const { sendTypingIndicator } = await import('@/lib/whatsapp/sender');
    sendTypingIndicator(shop.id, message.id).catch(() => null);
  }

  const { shouldBotRespond, markHumanTakeover, detectsHumanRequest } = await import('@/lib/whatsapp/bot-control');

  // (a) Client explicitly asks for a human
  if (detectsHumanRequest(messageText)) {
    await markHumanTakeover(shop.id, from, 'client_request').catch(() => null);
    const { sendWhatsAppMessage } = await import('@/lib/whatsapp/sender');
    await sendWhatsAppMessage({
      to: from,
      message: 'Te paso con una persona del equipo. En cuanto estén disponibles te responden por aquí.',
      shopId: shop.id,
    });
    log.info('[Meta] Human-request detected — escalated', { shopId: shop.id });
    return 'escalated';
  }

  // (b) Schedule + active human takeover gate
  // El primer mensaje de un paciente nuevo también va a la bandeja: si la conversación
  // aún no existe se crea aquí (antes la creaba el agente después de responder, y ese
  // primer mensaje —el más importante para recepción— nunca aparecía).
  // Nombre de perfil de WhatsApp tal como llega (sin el «Cliente» de relleno), para que
  // recepción vea un nombre en vez de un número. Se refresca si la persona lo cambia.
  const profileName = cleanProfileName(value.contacts?.[0]?.profile?.name);
  let conversation: { id: string; closedAutoReplySentAt: Date | null; contactName?: string | null } | null =
    await db.whatsAppConversation.findUnique({
      where: { phoneNumber_shopId: { phoneNumber: from, shopId: shop.id } },
      select: { id: true, closedAutoReplySentAt: true, contactName: true },
    });
  if (!conversation) {
    try {
      conversation = (await db.whatsAppConversation.upsert({
        where: { phoneNumber_shopId: { phoneNumber: from, shopId: shop.id } },
        update: profileName ? { contactName: profileName } : {},
        create: { shopId: shop.id, phoneNumber: from, stateJson: '{}', contactName: profileName },
        select: { id: true, closedAutoReplySentAt: true },
      })) ?? null;
    } catch (e: any) {
      // Nunca bloquea la respuesta al paciente.
      log.error('[Meta] No se pudo crear la conversación', { error: e?.message, shopId: shop.id });
    }
  } else if (profileName && conversation.contactName !== profileName) {
    await db.whatsAppConversation.update({
      where: { id: conversation.id },
      data: { contactName: profileName },
    }).catch((e: any) => log.error('[Meta] No se pudo guardar el nombre de WhatsApp', { error: e?.message, shopId: shop.id }));
  }

  // ── Bandeja de recepción (T45/T47) ───────────────────────────────────────
  //
  // El mensaje entrante se registra **antes** de los gates, no después. Si el bot está
  // silenciado —fuera de horario, en pausa, o porque una persona tomó el control— ese
  // mensaje es justo el que recepción necesita ver. Registrarlo después de los gates
  // dejaría la bandeja vacía precisamente cuando hace falta.
  //
  // Idempotente por `providerMessageId`: un reenvío del webhook no duplica el mensaje.
  if (conversation?.id) {
    const { recordInboundMessage } = await import('@/lib/inbox/ingest');
    await recordInboundMessage(db as never, {
      shopId: shop.id,
      conversationId: conversation.id,
      providerMessageId: message.id ?? null,
      body: messageText,
    }).catch((e) => {
      // Nunca bloquea la atención: perder una entrada de bandeja es peor que no
      // responder al paciente, pero mucho menos peor.
      log.error('[Meta] No se pudo registrar en bandeja', { error: e?.message, shopId: shop.id });
    });
  }
  // ── Asistente del dueño ───────────────────────────────────────────────────
  //
  // El dueño gestiona su agenda escribiendo a IAEVA desde su propio número. Va antes que
  // todo lo demás y antes de los gates: es la propia clínica, no un paciente. Solo si la
  // clínica lo activó (muchos dueños prueban el bot de pacientes desde su número).
  if (shop.ownerAssistantEnabled && serviced) {
    const { isOwnerPhone, runOwnerAssistant } = await import('@/lib/owner-assistant/agent');
    if (isOwnerPhone(shop.ownerNotificationPhone, from)) {
      await runOwnerAssistant(db as never, { shopId: shop.id, phone: from, message: messageText, conversationId: conversation?.id ?? null });
      return 'owner_assistant';
    }
  }

  // Baja de mensajes comerciales: se respeta siempre, antes que cualquier otra cosa.
  try {
    const { handleOptOut } = await import('@/lib/privacy/opt-out');
    if (await handleOptOut(db as never, { shopId: shop.id, phone: from, text: messageText })) return 'opt_out';
  } catch (e: any) {
    log.error('[Meta] Fallo al procesar baja', { error: e?.message, shopId: shop.id });
  }

  // ── Llenado de huecos ─────────────────────────────────────────────────────
  //
  // Un «sí»/«no» a una oferta de hueco lo resuelve el motor antes que el agente y antes
  // de los gates: la oferta caduca en minutos y el paciente ya dio su respuesta, aunque
  // el bot esté fuera de horario o en pausa. Solo intercepta si hay una oferta suya
  // reciente; si no, el mensaje sigue su camino normal.
  try {
    const { handleOfferReply } = await import('@/lib/gapfill/engine');
    const handled = await handleOfferReply(db as never, {
      shopId: shop.id,
      phone: from,
      text: messageText,
      payload: verifiedPayloadId,
    });
    if (handled) return 'gapfill_reply';
  } catch (e: any) {
    log.error('[Meta] Fallo al procesar respuesta de hueco', { error: e?.message, shopId: shop.id });
  }

  // Confirmación del día antes (riesgo de ausencia): un «sí» confirma la cita sin pasar
  // por el agente. «Necesito cambiarla» o un «no» siguen hacia el asistente.
  try {
    const { handleConfirmationReply } = await import('@/lib/noshow/confirm');
    const handled = await handleConfirmationReply(db as never, {
      shopId: shop.id,
      phone: from,
      text: messageText,
      payload: verifiedPayloadId,
    });
    if (handled) return 'confirmation_reply';
  } catch (e: any) {
    log.error('[Meta] Fallo al procesar confirmación', { error: e?.message, shopId: shop.id });
  }

  const decision = await shouldBotRespond(shop.id, conversation?.id ?? null);
  if (!decision.allowed) {
    if (decision.courtesyReply && decision.reason !== 'human_control' && decision.reason !== 'paused') {
      const lastSent = conversation?.closedAutoReplySentAt;
      const cooldownPassed = !lastSent || (Date.now() - new Date(lastSent).getTime()) > 24 * 60 * 60 * 1000;
      if (cooldownPassed) {
        const { sendWhatsAppMessage } = await import('@/lib/whatsapp/sender');
        await sendWhatsAppMessage({ to: from, message: decision.courtesyReply, shopId: shop.id });
        await db.whatsAppConversation.upsert({
          where: { phoneNumber_shopId: { phoneNumber: from, shopId: shop.id } },
          update: { closedAutoReplySentAt: new Date() },
          create: { shopId: shop.id, phoneNumber: from, phase: 'closed', stateJson: '{}', closedAutoReplySentAt: new Date() },
        });
      }
    }
    log.info('[Meta] Bot silenced', { reason: decision.reason, shopId: shop.id });
    return 'silenced';
  }

  // Process with AI chatbot
  let chatbotResponse;
  try {
    chatbotResponse = await handleMessage({
      message: messageText,
      shopId: shop.id,
      phoneNumber: from,
      clientName: contactName,
      shop,
      // Solo presente si vino de una interacción real con la plataforma (DEF-019).
      verifiedPayloadId: verifiedPayloadId ?? undefined,
    });
  } catch (aiErr: any) {
    log.error('[Meta] Chatbot handler error', { error: aiErr?.message, shopId: shop.id });
    chatbotResponse = { message: 'Disculpa, estoy teniendo problemas técnicos. Por favor intenta de nuevo en unos minutos.' };
  }

  if (!chatbotResponse) {
    return 'no_reply';
  }

  // T21/DEF-018: la política de seguridad cortó el turno (urgencia o consulta clínica).
  //
  // El mensaje fijo ya se enviará abajo, pero además hay que pasar la conversación a una
  // persona: el aviso dice «aviso al equipo de la clínica», y eso tiene que ser cierto.
  // Prometer atención humana sin activarla sería exactamente el tipo de afirmación falsa
  // que el plan prohíbe.
  if (chatbotResponse.policyAction) {
    await markHumanTakeover(shop.id, from, 'safety_policy').catch((err) =>
      log.error('[Meta] No se pudo escalar tras política de seguridad', {
        shopId: shop.id, error: err?.message })
    );
    log.warn('[Meta] Política de seguridad activada — conversación escalada', {
      shopId: shop.id, action: chatbotResponse.policyAction,
    });
  }

  const sender = await import('@/lib/whatsapp/sender');

  // If the chatbot response includes an interactive payload, send via the
  // matching helper. Each helper falls back to plain text on Twilio shops or
  // if Meta rejects the payload — the customer always sees something.
  let sendResult: { success: boolean; messageId?: string; error?: string };

  if (chatbotResponse.interactive?.kind === 'list') {
    const i = chatbotResponse.interactive;
    sendResult = await sender.sendInteractiveList({
      to: from,
      shopId: shop.id,
      bodyText: i.bodyText,
      buttonLabel: i.buttonLabel,
      sections: i.sections,
    });
  } else if (chatbotResponse.interactive?.kind === 'buttons') {
    const i = chatbotResponse.interactive;
    sendResult = await sender.sendInteractiveButtons({
      to: from,
      shopId: shop.id,
      bodyText: i.bodyText,
      buttons: i.buttons,
    });
  } else if (chatbotResponse.interactive?.kind === 'location') {
    const i = chatbotResponse.interactive;
    sendResult = await sender.sendLocation({
      to: from,
      shopId: shop.id,
      latitude: i.latitude,
      longitude: i.longitude,
      name: i.name,
      address: i.address,
    });
  } else {
    sendResult = await sender.sendWhatsAppMessage({
      to: from,
      message: chatbotResponse.message,
      shopId: shop.id,
    });
  }

  if (!sendResult.success) {
    log.error('[Meta] Failed to send response', { error: sendResult.error, shopId: shop.id });
    return 'send_failed';
  }

  // La respuesta de la IA también va a la bandeja (T45/T47).
  //
  // Solo si se envió: registrar un mensaje que falló mostraría a recepción algo que el
  // paciente nunca recibió, y la llevaría a no repetirlo.
  if (conversation?.id) {
    const { recordAiReply } = await import('@/lib/inbox/ingest');
    await recordAiReply(db as never, {
      shopId: shop.id,
      conversationId: conversation.id,
      body: chatbotResponse.message,
      providerMessageId: sendResult.messageId ?? null,
    }).catch((e) => {
      log.error('[Meta] No se pudo registrar la respuesta en bandeja', {
        error: e?.message, shopId: shop.id,
      });
    });
  }

  log.info('[Meta] Response sent', { shopId: shop.id });
  return 'sent';
}

/**
 * Nombre de perfil de WhatsApp limpio: sin caracteres de control y con un máximo de 80.
 * Es texto que elige un tercero; se muestra como texto plano, nunca como HTML.
 */
export function cleanProfileName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
   
  const v = raw.replace(/[\u0000-\u001f\u007f\u200b\u200c\u200e\u200f\u202a-\u202e]/g, '').trim().slice(0, 80);
  return v || null;
}
