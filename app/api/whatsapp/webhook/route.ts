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

import { deliveryFailure } from '@/lib/whatsapp/delivery-failure';
import { NextRequest, NextResponse, after } from 'next/server';
import { createHmac, timingSafeEqual } from 'crypto';
import { db } from '@/lib/database';
import { processInboundMessage, type InboundOutcome } from '@/lib/whatsapp/inbound-processor';
import { checkRateLimit, extractIP, rateLimitResponse } from '@/lib/rate-limit';
import { log } from '@/lib/logger';
import { resolveShopForMetaEvent, type ShopLookupDb } from '@/lib/whatsapp/resolve-shop';

/** Mask phone number for logging: +1809****567 */
function maskPhone(phone: string): string {
  if (!phone || phone.length < 6) return '***';
  return phone.slice(0, 4) + '****' + phone.slice(-3);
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
 * Límite de la función. Debe quedar por debajo del lease de la bandeja (2 min,
 * `lib/messaging/inbox.ts`): si la petición pudiera seguir viva tras caducar el lease, el
 * cron reclamaría el mismo mensaje mientras se procesa y el paciente recibiría dos
 * respuestas.
 */
export const maxDuration = 60;

/**
 * POST /api/whatsapp/webhook
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();

    // E2E-M11: el límite por IP frenaba a Meta, que envía desde pocas IPs. Las peticiones
    // sin firma válida se limitan por IP (frena el ruido); las firmadas, por número.
    const signature = request.headers.get('x-hub-signature-256');
    if (!verifyWebhookSignature(rawBody, signature)) {
      const { success } = await checkRateLimit(extractIP(request), 'webhook');
      if (!success) return rateLimitResponse();
      log.warn('[Meta] Invalid webhook signature');
      return new NextResponse('Unauthorized', { status: 401 });
    }

    const body = JSON.parse(rawBody);

    const numberKey: string | undefined =
      body?.entry?.[0]?.changes?.[0]?.value?.metadata?.phone_number_id ?? body?.entry?.[0]?.id;
    if (numberKey) {
      const { success } = await checkRateLimit(String(numberKey), 'webhookNumber');
      if (!success) return rateLimitResponse();
    }

    if (body.object !== 'whatsapp_business_account') {
      return NextResponse.json({ error: 'Not a WhatsApp event' }, { status: 404 });
    }

    // Meta puede agrupar varios eventos en una entrega. Antes solo se leía el primero y el
    // resto se perdía sin rastro.
    const changes: Array<{ entry: any; change: any }> = (body.entry ?? []).flatMap((entry: any) =>
      (entry?.changes ?? []).map((change: any) => ({ entry, change })));

    let response: NextResponse | null = null;
    for (const { entry, change } of changes) {
      const res = await handleChange(entry, change);
      // La peor respuesta manda: un fallo tiene que llegar a Meta para que reintente.
      if (!response || res.status > response.status) response = res;
    }
    return response ?? NextResponse.json({ success: true });

  } catch (error: any) {
    log.error('[Meta] Unhandled webhook error', { error: error?.message, stack: error?.stack?.substring(0, 300) });
    return NextResponse.json(
      { error: 'Webhook processing failed' },
      { status: 500 }
    );
  }
}

async function handleChange(entry: any, change: any): Promise<NextResponse> {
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
      await handleTemplateStatus(value, entry?.id).catch((e) =>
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
      let response: NextResponse = NextResponse.json({ success: true });
      for (const message of value.messages) {
        // Cada mensaje viaja solo: se deduplica, se guarda y se recupera por separado.
        const contacts = (value.contacts ?? []).filter((c: any) => !c?.wa_id || c.wa_id === message?.from);
        response = await handleIncoming({ ...value, contacts, messages: [message] });
      }
      return response;
    }

    return NextResponse.json({ success: true });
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

    const failure = deliveryFailure(st);
    if (failure) log.error('[Meta] Mensaje no entregado', { shopId: shop.id, ...failure });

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
async function handleTemplateStatus(value: any, entryId?: string): Promise<void> {
  const nombre = value?.message_template_name;
  const estado = value?.event ?? value?.new_status;
  const motivo = value?.reason;

  if (!nombre || !estado) return;

  // El evento llega con el id de la cuenta de WhatsApp, no con el del número, y lo trae
  // `entry.id`, fuera de `value`.
  const businessAccountId = entryId ?? value?.waba_id ?? value?.business_account_id;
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
 * La lógica vive en `lib/whatsapp/resolve-shop.ts`: solo datos fijados por el servidor,
 * nunca el teléfono editable de la ficha (revisión de seguridad 2026-12-22, A1).
 */
async function resolveShopForEvent(
  phoneNumberId: string | undefined,
  businessNumber: string | undefined,
): Promise<{ id: string } | null> {
  return resolveShopForMetaEvent(db as unknown as ShopLookupDb, phoneNumberId, businessNumber);
}

async function handleIncoming(value: any): Promise<NextResponse> {
  const message = value.messages[0];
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

  let eventId: string;
  if (!message.id) {
    // Sin identificador no hay clave de deduplicación ni forma de reprocesar: se atiende
    // en la petición, como antes.
    const outcome = await processInboundMessage(value, shopForDedup.id);
    return outcomeResponse(outcome);
  }

  {
    const { recordInboundEvent } = await import('@/lib/messaging/inbox');
    const recorded = await recordInboundEvent(db, {
      provider: 'meta',
      providerAccountId: phoneNumberIdEarly || businessNumber || 'unknown',
      eventId: message.id,
      shopId: shopForDedup.id,
      // T15: lo necesario para reprocesar si esta petición muere. Se borra al cerrar.
      payload: value,
      // Nace reclamado: el cron solo lo toca si el lease caduca (la función murió).
      claimFor: 'webhook',
    });
    if (recorded.duplicate) {
      // Reintento de Meta de un mensaje ya visto. 200 significa "conocido", no
      // "procesado otra vez".
      log.info('[Meta] Duplicate event ignored', { shopId: shopForDedup.id });
      return NextResponse.json({ success: true, duplicate: true });
    }
    eventId = recorded.id;
  }

  // E2E-M6: el evento ya está guardado y reclamado por esta función (lease de 2 min), así
  // que se responde 200 a Meta al momento y el agente trabaja después con `after()`.
  // Antes la respuesta esperaba al modelo: la latencia era la del LLM y, al saturarse,
  // Meta reintentaba. Si la función muere a medias, el lease caduca y el cron lo recupera.
  after(() => processRecordedEvent(value, shopForDedup.id, eventId));
  return NextResponse.json({ success: true, queued: true });
}

/**
 * T15: el procesamiento se cierra siempre sobre el evento.
 *
 * Éxito → `processed` (y se borra el contenido). Excepción → vuelve a `pending` y lo
 * reintenta el cron. Si la función muere aquí dentro, el lease caduca y el cron también
 * lo recupera.
 */
async function processRecordedEvent(value: any, shopId: string, eventId: string): Promise<void> {
  const { completeInboundEvent, failInboundEvent } = await import('@/lib/messaging/inbox');
  try {
    await processInboundMessage(value, shopId);
  } catch (error: any) {
    log.error('[Meta] Fallo al procesar — queda para reintento', { error: error?.message, shopId });
    await failInboundEvent(db, eventId, error?.message ?? String(error)).catch((e) =>
      log.error('[Meta] No se pudo marcar el fallo del evento', { error: e?.message }),
    );
    return;
  }
  await completeInboundEvent(db, eventId).catch((e) =>
    log.error('[Meta] No se pudo cerrar el evento', { error: e?.message }),
  );
}

function outcomeResponse(outcome: InboundOutcome): NextResponse {
  if (outcome === 'awaiting_voice_confirmation') {
    return NextResponse.json({ success: true, awaitingVoiceConfirmation: true });
  }
  if (outcome === 'send_failed') {
    return NextResponse.json({ success: false, error: 'send_failed' });
  }
  return NextResponse.json({ success: true });
}
