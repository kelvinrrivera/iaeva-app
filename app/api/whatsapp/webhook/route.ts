/**
 * Meta WhatsApp Cloud API Webhook Receiver
 *
 * Receives incoming messages from WhatsApp/Meta Cloud API
 * Handles webhook verification (GET) and message processing (POST)
 *
 * Branching by `change.field`:
 *   - `messages`            → inbound client message → bot
 *   - `smb_message_echoes`  → owner replied from WhatsApp Business app → human takeover
 *
 * Meta Documentation: https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks
 */

import { NextRequest, NextResponse } from 'next/server';
import { createHmac, timingSafeEqual } from 'crypto';
import { db } from '@/lib/database';
import { handleMessage } from '@/lib/whatsapp/chatbot-handler';
import { transcribeMetaVoiceNote } from '@/lib/whatsapp/voice-transcriber';
import { requiresWrittenConfirmation, confirmationPrompt } from '@/lib/audio/policy';
import { checkRateLimit, extractIP, rateLimitResponse } from '@/lib/rate-limit';
import { log } from '@/lib/logger';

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
function describeInteractiveSelection(id: string, title: string): string {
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
 * Verify Meta webhook signature (X-Hub-Signature-256)
 */
function verifyWebhookSignature(rawBody: string, signature: string | null): boolean {
  const appSecret = process.env.FACEBOOK_APP_SECRET;
  if (!appSecret) {
    log.error('[Meta] FACEBOOK_APP_SECRET not set — rejecting webhook');
    return false;
  }
  if (!signature) return false;
  const expectedSignature = 'sha256=' + createHmac('sha256', appSecret).update(rawBody).digest('hex');
  if (expectedSignature.length !== signature.length) return false;
  return timingSafeEqual(Buffer.from(expectedSignature), Buffer.from(signature));
}

/**
 * GET /api/whatsapp/webhook
 *
 * Used for webhook verification by Meta
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');

  // Verify the token matches our environment variable
  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;

  if (
    mode === 'subscribe' &&
    token && verifyToken &&
    token.length === verifyToken.length &&
    timingSafeEqual(Buffer.from(token), Buffer.from(verifyToken))
  ) {
    log.info('[Meta] Webhook verification successful');
    return new NextResponse(challenge ?? '', { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }

  log.warn('[Meta] Webhook verification failed: token mismatch');
  return new NextResponse('Forbidden', { status: 403 });
}

/**
 * POST /api/whatsapp/webhook
 */
export async function POST(request: NextRequest) {
  try {
    const ip = extractIP(request);
    const { success } = await checkRateLimit(ip, 'webhook');
    if (!success) return rateLimitResponse();

    const rawBody = await request.text();

    const signature = request.headers.get('x-hub-signature-256');
    if (!verifyWebhookSignature(rawBody, signature)) {
      log.warn('[Meta] Invalid webhook signature');
      return new NextResponse('Unauthorized', { status: 401 });
    }

    const body = JSON.parse(rawBody);

    if (body.object !== 'whatsapp_business_account') {
      return NextResponse.json({ error: 'Not a WhatsApp event' }, { status: 404 });
    }

    const entry = body.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;

    // 1. Empty payload — nothing to do
    if (!value) {
      return NextResponse.json({ success: true });
    }

    // 2. Recibos de entrega (entregado / leído / fallido).
    //
    // Antes se descartaban. Eso dejaba `applyDeliveryReceipt` sin nadie que lo llamara:
    // todos los mensajes salientes se quedaban en `sent` para siempre, y la bandeja no
    // podía distinguir «llegó» de «no sabemos».
    if (value.statuses) {
      await handleStatuses(value).catch((e) =>
        log.error('[Meta] No se pudo aplicar el recibo', { error: e?.message }),
      );
      return NextResponse.json({ success: true });
    }

    // 3. Cambios de estado de plantilla (T43).
    //
    // Una plantilla rechazada por Meta no se puede usar, y hasta ahora nadie se enteraba
    // hasta que fallaba un envío. `template_rejected` tenía causa y acción definidas, pero
    // nada la emitía.
    if (change.field === 'message_template_status_update') {
      await handleTemplateStatus(value).catch((e) =>
        log.error('[Meta] No se pudo registrar el cambio de plantilla', { error: e?.message }),
      );
      return NextResponse.json({ success: true });
    }

    // 4. Coexistence echoes — owner sent from WhatsApp Business app
    if (change.field === 'smb_message_echoes' && Array.isArray(value.message_echoes)) {
      await handleEchoes(value);
      return NextResponse.json({ success: true });
    }

    // 5. Inbound client messages
    if (change.field === 'messages' && Array.isArray(value.messages)) {
      return await handleIncoming(value);
    }

    return NextResponse.json({ success: true });

  } catch (error: any) {
    log.error('[Meta] Unhandled webhook error', { error: error?.message, stack: error?.stack?.substring(0, 300) });
    return NextResponse.json(
      { error: 'Webhook processing failed' },
      { status: 500 }
    );
  }
}

/**
 * Aplica los recibos de entrega de Meta a los mensajes de la bandeja.
 *
 * Meta envía `sent`, `delivered`, `read` y `failed`. Solo se avanza: un recibo que llega
 * tarde no retrocede el estado, porque Meta no garantiza el orden de los webhooks y
 * retroceder mostraría a recepción que un mensaje leído «ya no» lo está.
 */
async function handleStatuses(value: any): Promise<void> {
  const phoneNumberId = value.metadata?.phone_number_id;
  if (!phoneNumberId) return;

  const shop = await db.shop.findFirst({
    where: { metaPhoneNumberId: phoneNumberId },
    select: { id: true },
  });
  if (!shop) return;

  const { applyDeliveryReceipt } = await import('@/lib/inbox/commands');

  for (const st of value.statuses ?? []) {
    const id = st?.id;
    const estado = st?.status;
    if (!id || !estado) continue;

    // `sent` ya lo pusimos al encolar; no aporta nada volver a aplicarlo.
    if (estado !== 'delivered' && estado !== 'read' && estado !== 'failed') continue;

    // La marca viene en segundos. Sin ella no se puede afirmar nada, así que se usa el
    // instante de recepción en vez de inventar una fecha.
    const cuando = st.timestamp
      ? new Date(Number(st.timestamp) * 1000)
      : new Date();

    await applyDeliveryReceipt(
      db as never,
      { shopId: shop.id },
      id,
      estado,
      cuando,
      st?.errors?.[0]?.title ?? st?.errors?.[0]?.message ?? undefined,
    ).catch(() => null);
  }
}

/**
 * Cambios de estado de una plantilla (T43).
 *
 * Meta aprueba, rechaza o pausa plantillas de forma asíncrona. Una rechazada no se puede
 * usar, y hasta ahora nadie se enteraba hasta que fallaba un envío — con el paciente
 * esperando una confirmación que no iba a llegar.
 *
 * Se abre incidente solo con `REJECTED` y `PAUSED`. `APPROVED` cierra el que hubiera.
 */
async function handleTemplateStatus(value: any): Promise<void> {
  const nombre = value?.message_template_name;
  const estado = value?.event ?? value?.new_status;
  const motivo = value?.reason;

  if (!nombre || !estado) return;

  // El evento llega con el id de la cuenta de WhatsApp, no con el del número.
  const businessAccountId = value?.waba_id ?? value?.business_account_id;
  const shop = businessAccountId
    ? await db.shop.findFirst({
        where: { metaBusinessAccountId: String(businessAccountId) },
        select: { id: true },
      })
    : null;

  if (!shop) {
    log.warn('[Meta] Cambio de plantilla de una cuenta desconocida', { nombre, estado });
    return;
  }

  // Reflejar el estado en el catálogo: es lo que consulta `decideSendMode` para decidir
  // si una plantilla autoriza un envío fuera de la ventana de 24 h.
  await db.whatsAppTemplate.updateMany({
    where: { shopId: shop.id, name: nombre },
    data: { status: String(estado).toUpperCase() },
  }).catch(() => null);

  const rechazada = ['REJECTED', 'PAUSED', 'DISABLED'].includes(String(estado).toUpperCase());

  const { openIncident } = await import('@/lib/whatsapp/connection-health');

  if (rechazada) {
    await openIncident(db as never, { shopId: shop.id }, {
      cause: 'template_rejected',
      detail: `Plantilla "${nombre}": ${estado}${motivo ? ` — ${motivo}` : ''}`,
    }).catch(() => null);
    return;
  }

  // Aprobada: si había incidente por esta causa, se cierra con la evidencia de que Meta
  // la aprobó. No se cierran otras causas: este evento no dice nada sobre ellas.
  if (String(estado).toUpperCase() === 'APPROVED') {
    const abiertos = await db.channelIncident.findMany({
      where: { shopId: shop.id, cause: 'template_rejected', resolvedAt: null },
      select: { id: true },
    });

    if (abiertos.length > 0) {
      await db.channelIncident.updateMany({
        where: { id: { in: abiertos.map((i) => i.id) } },
        data: {
          resolvedAt: new Date(),
          resolvedBy: `meta: plantilla "${nombre}" aprobada`,
        },
      }).catch(() => null);
    }
  }
}

/**
 * Handle smb_message_echoes — owner sent a message from their WhatsApp Business app.
 * Each echo means the owner is replying manually to a client; mark that conversation
 * as HUMAN takeover so the bot doesn't talk over them.
 */
async function handleEchoes(value: any): Promise<void> {
  const phoneNumberId = value.metadata?.phone_number_id;
  if (!phoneNumberId) return;
  const shop = await db.shop.findFirst({
    where: { metaPhoneNumberId: phoneNumberId },
    select: { id: true },
  });
  if (!shop) {
    log.warn('[Meta] Echo for unknown phone_number_id', { phoneNumberId });
    return;
  }
  const { markHumanTakeover } = await import('@/lib/whatsapp/bot-control');
  for (const echo of value.message_echoes) {
    const recipient = echo?.to;
    if (!recipient) continue;
    await markHumanTakeover(shop.id, recipient, 'manual_reply').catch(err =>
      log.warn('[Meta] Echo takeover failed', { error: err?.message, recipient: maskPhone(recipient) })
    );
    log.info('[Meta] Coexistence echo — bot silenced', { shopId: shop.id, to: maskPhone(recipient) });
  }
}

/**
 * Handle messages — inbound client message → AI chatbot.
 */
/**
 * Resuelve la clínica destinataria de un evento de Meta.
 *
 * Extraído para que la deduplicación (que necesita el tenant en su clave) y el
 * procesamiento usen **el mismo criterio**: dos resoluciones distintas podrían discrepar y
 * deduplicar contra una clínica mientras se procesa para otra.
 *
 * Se prefiere `phone_number_id` por ser estable; el número visible es respaldo porque
 * puede llegar con distinto formato.
 */
async function resolveShopForEvent(
  phoneNumberId: string | undefined,
  businessNumber: string | undefined,
): Promise<{ id: string } | null> {
  const orClauses: object[] = [];
  if (phoneNumberId) orClauses.push({ metaPhoneNumberId: phoneNumberId });
  if (businessNumber) {
    orClauses.push({ whatsappPhoneNumber: businessNumber });
    orClauses.push({ whatsappPhoneNumber: businessNumber.replace(/\D/g, '') });
    orClauses.push({ phoneNumber: businessNumber });
  }
  if (orClauses.length === 0) return null;

  return db.shop.findFirst({ where: { OR: orClauses }, select: { id: true } });
}

async function handleIncoming(value: any): Promise<NextResponse> {
  const message = value.messages[0];
  const from = message.from;
  const contactName = value.contacts?.[0]?.profile?.name || 'Cliente';
  const businessNumber = value.metadata?.display_phone_number;

  // ── DEF-009: deduplicar ANTES de trabajar ──────────────────────────────────
  //
  // Meta reintenta la entrega si no recibe 200 dentro de su ventana. Todo lo que hay
  // debajo —descargar audio, transcribir, llamar al LLM, ejecutar herramientas, enviar—
  // puede tardar más que esa ventana, así que sin esta comprobación el MISMO mensaje se
  // procesaba varias veces: respuestas duplicadas al paciente y modelo pagado por cada
  // reintento.
  //
  // La resolución del shop se adelanta aquí porque la clave de deduplicación incluye el
  // tenant. Antes ocurría después de la transcripción, que es justo la parte lenta.
  const phoneNumberIdEarly = value.metadata?.phone_number_id;
  const shopForDedup = await resolveShopForEvent(phoneNumberIdEarly, businessNumber);

  if (!shopForDedup) {
    // Sin clínica asociada no hay nada que procesar. 200 para que Meta no reintente:
    // el reintento tampoco encontraría destinatario.
    log.warn('[Meta] Shop not found', { phoneNumberId: phoneNumberIdEarly });
    return NextResponse.json({ success: true });
  }

  if (message.id) {
    const { recordInboundEvent } = await import('@/lib/messaging/inbox');
    const dedup = await recordInboundEvent(db, {
      provider: 'meta',
      providerAccountId: phoneNumberIdEarly || businessNumber || 'unknown',
      eventId: message.id,
      shopId: shopForDedup.id,
    });

    if (dedup.duplicate) {
      // Reintento de Meta de un mensaje ya visto. 200 significa "conocido", no
      // "procesado otra vez".
      log.info('[Meta] Duplicate event ignored', { shopId: shopForDedup.id });
      return NextResponse.json({ success: true, duplicate: true });
    }
  }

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
    return NextResponse.json({ success: true });
  }

  // El shop ya se resolvió arriba para deduplicar; se reutiliza en lugar de repetir la
  // consulta, para que no puedan divergir dos criterios de resolución.
  const shop = await db.shop.findUniqueOrThrow({
    where: { id: shopForDedup.id },
    include: { memberships: true },
  });

  // T26: una nota de voz con datos críticos se confirma ANTES de llegar al agente.
  //
  // Se responde repitiendo lo transcrito y se corta aquí: el agente no ve el mensaje, así
  // que no puede reservar ni cancelar sobre una transcripción dudosa. La respuesta del
  // paciente entra como texto normal en el siguiente turno, que es la vía fiable.
  if (voiceNeedsConfirmation) {
    const { sendWhatsAppMessage } = await import('@/lib/whatsapp/sender');
    await sendWhatsAppMessage({
      to: from,
      message: confirmationPrompt(messageText),
      shopId: shop.id,
    });
    return NextResponse.json({ success: true, awaitingVoiceConfirmation: true });
  }

  log.info('[Meta] Processing for shop', { shopId: shop.id, from: maskPhone(from) });

  // Fire-and-forget: show "✓✓ leído" + "escribiendo..." while we generate the reply.
  // Meta auto-clears the indicator when our actual response is sent (or after 25s).
  if (message.id) {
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
    return NextResponse.json({ success: true });
  }

  // (b) Schedule + active human takeover gate
  const conversation = await db.whatsAppConversation.findUnique({
    where: { phoneNumber_shopId: { phoneNumber: from, shopId: shop.id } },
    select: { id: true, closedAutoReplySentAt: true },
  });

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
    return NextResponse.json({ success: true });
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
    return NextResponse.json({ success: true });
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
    return NextResponse.json({ success: false, error: 'send_failed' });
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
  return NextResponse.json({ success: true });
}
