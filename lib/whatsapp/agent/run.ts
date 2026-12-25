/**
 * Agent orchestrator.
 *
 * Wraps the AI SDK's `generateText` with our tools + system prompt + context.
 * The SDK handles the LLM ↔ tool loop internally (stopWhen `stepCountIs`).
 *
 * Returns a `ChatbotResponse` shape compatible with the existing webhook
 * dispatcher, so the rest of the pipeline (typing indicator, interactive
 * sending) stays untouched.
 */

import { generateText, stepCountIs } from 'ai';
import { db } from '@/lib/database';
import { redactPhone } from '@/lib/privacy/redaction';
import { classifyPatientMessage, type PolicyAction } from '@/lib/ai/policy';
import { parseVerifiedAction } from '@/lib/ai/provenance';
import { asksIfHuman, onDemandDisclosure, needsOpeningDisclosure, withClosingDisclosure, withOpeningDisclosure } from '@/lib/ai/disclosure';
import { DEFAULT_MODEL } from '@/lib/gemini';
import { createOpenAI } from '@ai-sdk/openai';
import { buildAgentContext } from './context-builder';
import { buildSystemPrompt } from './system-prompt';
import { ANY_PROFESSIONAL, saidTime, notePatientQuestion, sayHorario, buildTools, type ToolContext, type ScratchState, type PendingInteractive } from './tools';
import type { LanguageModel, ModelMessage } from 'ai';
import { doneReply, fallbackModel, FALLBACK_TIMEOUT, PRIMARY_TIMEOUT, trackEffects, type EffectLog } from './fallback';
import type { ProposedAction } from './proposed-actions';

// El agent SIEMPRE usa OpenAI. Si un shop tiene un modelId Gemini guardado
// (legado), lo ignoramos y usamos el default OpenAI.
const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const OPENAI_MODEL_IDS = new Set(['gpt-5.4-mini', 'gpt-4.1-mini', 'gpt-4.1-nano', 'gpt-4.1']);

export interface AgentInput {
  shopId: string;
  phoneNumber: string;
  clientName: string;
  message: string;
  /**
   * DEF-019/AI-01: identificador del botón pulsado. SOLO lo rellena el webhook desde
   * `interactive.*_reply`. Un texto que imite el formato interno no lo produce.
   */
  verifiedPayloadId?: string;
  /**
   * Modo de aprobación: el turno se prepara pero no se aplica. `prior` es el borrador que
   * seguía pendiente, para no perder lo que el paciente ya había elegido.
   */
  supervised?: { prior: { body: string; state: ScratchState; labels: string[] } | null };
}

export interface AgentResponse {
  message: string;
  interactive?: PendingInteractive | undefined;
  appointmentCreated?: boolean;
  appointmentId?: string;
  /**
   * T21: presente cuando la política de seguridad cortó el turno antes de invocar al
   * modelo. El webhook lo usa para escalar a una persona: una urgencia o una consulta
   * clínica no se resuelven con una respuesta automática.
   */
  policyAction?: PolicyAction;
  /** Solo en modo de aprobación: lo que hay que guardar como borrador en vez de enviar. */
  draft?: { state: ScratchState; actions: ProposedAction[] };
}

const MAX_STEPS = 10; // Booking flow can need: picker → slots → picker → confirmation → create

/** Da la cita por hecha. «En cuanto confirmes, queda reservada» no cuenta: es condicional. */
const CLAIMS_BOOKING = /^(?![^]*\b(?:en cuanto|cuando|si) (?:me |lo |la )?(?:confirm|dig|quier|dese|acept))[^]*(?:(?:^|\n)\W*confirmada\b|\b(?:queda|qued[oó]|ha quedado|est[aá]|tienes|tiene|dej[eé]|dejamos)\b[^.?!¿]{0,40}\b(?:confirmada|agendada|reservada|programada)\b|\b(?:te|le|la) (?:agend[eé]|reserv[eé]|hemos (?:agendado|reservado))\b)/i;

const NOT_BOOKED_NOTE =
  '\n\n# CORRECCIÓN\nIbas a decir que la cita está confirmada, pero NO existe en la agenda. ' +
  'Para reservar hace falta: servicio (lookup_service_by_name si lo escribió), profesional, present_confirmation y, ' +
  'cuando el cliente confirme ese resumen, create_appointment. Da ahora el paso que falte. No digas que está confirmada.';
const NOT_BOOKED_REPLY =
  'Todavía no hay ninguna cita guardada con esos datos. Para dejarla lista: ¿qué servicio, qué día y a qué hora?';

/** «¿Tienen a las 2:00 PM?», «a las 9 am por favor»: pide esa hora y nada más. */
function onlyAsksForTime(message: string): boolean {
  const rest = message.toLowerCase()
    .replace(/\b\d{1,2}([:.]\d{2})?\s*(a\.?\s?m\b\.?|p\.?\s?m\b\.?|(de|por) la (mañana|tarde|noche))?/, ' ');
  return message.length <= 60 && !/\d/.test(rest) &&
    !/\b(no|ni|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|hoy|mañana|pasado|semana|mes|cancel\w*|cambi\w*|mover|cu[aá]nto|precio|cuesta|servicio|doctor\w*|dra?|con)\b/.test(rest);
}

/** «Me da igual el doctor», «con cualquiera»: ya contestó con quién. */
const NO_PREFERENCE = /\bcon cualquiera\b|\bcualquier (doctor|doctora|profesional|especialista)\b|^\W*(me da (igual|lo mismo)|cualquiera( est[aá] bien)?|con quien sea)\W*$|\bme da (igual|lo mismo) (el|la|con|qu[eé]|quien|qui[eé]n)\b.{0,20}(doctor|profesional|especialista|qui[eé]n)/i;

/** «Trátame de usted» / «me puedes tutear»: se recuerda, no se deja a la memoria del modelo. */
function askedAddress(message: string): 'usted' | 'tu' | null {
  const m = /\b(?:tr[aá]t|h[aá]bl)[a-záéíóú]*\s+de\s+(usted|t[uú])\b/i.exec(message);
  if (m) return /usted/i.test(m[1]) ? 'usted' : 'tu';
  return /\b(?:puedes|puede)\s+tutearme\b|\bme\s+(?:puedes|puede)\s+tutear\b/i.test(message) ? 'tu' : null;
}

function getModelInstance(modelId: string) {
  // El agent SOLO usa OpenAI. Ids no-OpenAI caen al default.
  const safeId = OPENAI_MODEL_IDS.has(modelId) ? modelId : DEFAULT_MODEL;
  return openai(safeId);
}

export async function runAgent(input: AgentInput): Promise<AgentResponse> {
  const { shopId, phoneNumber, clientName, message } = input;

  // ── T21/DEF-018: política de seguridad ANTES de invocar al modelo ──────────
  //
  // El prompt del agente no tenía ninguna restricción clínica: cero menciones a
  // diagnóstico, medicación o urgencias. «Me duele el pecho y no puedo respirar» recibía
  // lo que el modelo decidiera generar.
  //
  // La comprobación vive aquí y no en el prompt a propósito (G4: «restricciones clínicas
  // aplicadas fuera del prompt»). Un prompt es una sugerencia: el modelo puede ignorarla,
  // una inyección contradecirla y el editor de personalidad del tenant sobrescribirla.
  // Esto se ejecuta siempre.
  //
  // Ante urgencia o consulta clínica el modelo NO redacta: se devuelve un texto fijo
  // aprobado y ninguna herramienta, de modo que no puede agendar ni improvisar una
  // valoración.
  // El país de la clínica, solo para dar el número de emergencias verificado. Consulta
  // mínima a propósito: la política corre antes de construir el contexto completo, para no
  // gastar trabajo —ni llamar al modelo— ante una posible urgencia.
  const clinic = await db.shop.findUnique({ where: { id: shopId }, select: { country: true, name: true } });

  // ── AI Act, art. 50.1: aviso de IA (T21) ──────────────────────────────────
  //
  // Fuera del prompt, como la política clínica: que el paciente sepa que habla con una IA
  // no puede depender de lo que el modelo decida escribir ni de la personalidad que
  // configure la clínica. Dos momentos: al empezar (o tras 30 días sin hablar) y cada vez
  // que pregunte si habla con una persona.
  const lastAssistant = await db.chatHistory.findFirst({
    where: { shopId, phoneNumber, role: 'assistant' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  const mustDisclose = needsOpeningDisclosure(lastAssistant?.createdAt ?? null);

  const policy = classifyPatientMessage(message, 'es', clinic?.country ?? null);

  if (policy.mandatoryReply) {
    console.warn('[agent] Política de seguridad aplicada', {
      shopId,
      phone: redactPhone(phoneNumber),
      action: policy.action,
      reasonCode: policy.reasonCode,
    });

    return {
      // Lo urgente va primero; el aviso de IA, detrás.
      message: mustDisclose ? withClosingDisclosure(policy.mandatoryReply, clinic?.name) : policy.mandatoryReply,
      interactive: undefined,
      appointmentCreated: false,
      appointmentId: undefined,
      // El webhook usa esto para escalar a una persona.
      policyAction: policy.action,
    };
  }

  if (asksIfHuman(message)) {
    const reply = onDemandDisclosure();
    db.chatHistory
      .createMany({
        data: [
          { shopId, phoneNumber, role: 'user', content: message, source: 'whatsapp' },
          { shopId, phoneNumber, role: 'assistant', content: reply, source: 'agent' },
        ],
      })
      .catch(err => console.error('[agent] Failed to persist disclosure turn:', err));
    return { message: reply, interactive: undefined, appointmentCreated: false, appointmentId: undefined };
  }

  // 1. Build everything the agent will see
  const ctx = await buildAgentContext({ shopId, phoneNumber, fallbackClientName: clientName });

  // NOTA: el filtro off-topic vive en el system prompt (regla 2b). El LLM
  // tiene mejor comprensión del español dominicano informal que cualquier
  // regex, así que delegamos el rechazo al modelo y pagamos los ~50 tokens
  // por mensaje off-topic. False positives = 0, vs los ~5-15% que tendría regex.

  // 2. Load previous scratch from conversation (so multi-turn collected fields persist)
  const conv = await db.whatsAppConversation.findUnique({
    where: { phoneNumber_shopId: { phoneNumber, shopId } },
    select: { stateJson: true },
  });
  let scratch: ScratchState = {};
  try {
    const parsed = conv?.stateJson ? JSON.parse(conv.stateJson) : null;
    if (parsed && typeof parsed === 'object' && parsed.collected) {
      scratch = parsed.collected as ScratchState;
    }
  } catch {
    /* keep empty scratch on parse failure */
  }
  const prior = input.supervised?.prior ?? null;
  // El paciente no vio ese borrador: solo cuenta como enseñado lo que ya se le había enviado.
  if (prior) scratch = { ...prior.state, confirmShown: scratch.confirmShown };

  // DEF-019 / AI-01: la confirmación depende de la PROCEDENCIA del evento, no del texto.
  //
  // Antes esto era `message.match(/\[ACCIÓN DEL CLIENTE\][^]*serviceId=([\w-]+)/)`. El
  // comentario decía «The LLM cannot set this flag — that's the whole point», y era cierto
  // para el modelo; pero **el paciente sí podía**, escribiendo ese texto en WhatsApp. Y
  // `serviceConfirmedByClient` es justo la bandera que las herramientas exigen para
  // aceptar una reserva.
  //
  // `verifiedPayloadId` solo lo rellena el webhook desde `interactive.*_reply`, que
  // garantiza la plataforma.
  const verifiedAction = input.verifiedPayloadId
    ? parseVerifiedAction({ kind: 'button', payloadId: input.verifiedPayloadId, title: '' })
    : null;

  if (verifiedAction?.type === 'service_selected') {
    if (scratch.serviceId !== verifiedAction.value) scratch.movingAppointmentId = undefined;
    scratch.serviceId = verifiedAction.value;
    scratch.serviceConfirmedByClient = true;
  }
  if (verifiedAction?.type === 'professional_selected') {
    scratch.professionalId = verifiedAction.value;
  }

  // Cancelar reinicia el flujo. También exige botón verificado.
  if (verifiedAction?.type === 'booking_cancelled') {
    scratch.serviceConfirmedByClient = false;
    scratch.serviceId = undefined;
    scratch.serviceName = undefined;
    scratch.lastSlotsOffered = undefined;
    scratch.lastSlotsDate = undefined;
    scratch.confirmShown = undefined;
    scratch.movingAppointmentId = undefined;
  }

  // 3. Build tool context — tools mutate `scratch` and `pendingInteractive` as side effects
  //
  // Cada intento parte de su propia copia: si el proveedor principal cae a medias, lo que
  // dejó a medio escribir no puede contaminar al suplente.
  const newToolContext = (): ToolContext => ({
    shopId,
    phoneNumber,
    clientId: ctx.clientId,
    shopTimezone: ctx.shopTimezone,
    // T24: decide si las horas se dicen en 12 h o en 24 h.
    shopCountry: ctx.shopCountry,
    shopCurrency: ctx.currency,
    scratch: structuredClone(scratch),
    pendingInteractive: null,
    saidTime: saidTime(message),
    guidedDemo: ctx.guidedDemo,
    proposed: input.supervised ? [] : undefined,
  });
  let toolCtx = newToolContext();
  let effects: EffectLog = { pending: 0, done: [] };

  // 4. Resolve which model to use
  const modelId = ctx.modelId || DEFAULT_MODEL;
  const model = getModelInstance(modelId);

  // 5. Build the messages array: history + current user message
  if (!scratch.professionalId && NO_PREFERENCE.test(message)) scratch.professionalId = ANY_PROFESSIONAL;
  const asked = askedAddress(message);
  if (asked) scratch.address = asked;
  if (scratch.address) ctx.clientPreferredAddress = scratch.address;
  const systemPrompt = buildSystemPrompt(ctx, scratch) + (prior ? unseenDraftNote(prior) : '');
  const messages: ModelMessage[] = [
    ...ctx.history.map<ModelMessage>(h => ({ role: h.role, content: h.content })),
    { role: 'user', content: message },
  ];

  // 6. Persist the inbound user message in chat history (fire-and-forget)
  db.chatHistory
    .create({
      data: {
        shopId,
        phoneNumber,
        role: 'user',
        content: message,
        source: 'whatsapp',
        clientId: ctx.clientId ?? null,
      },
    })
    .catch(err => console.error('[agent] Failed to persist user message:', err));

  // 7. Run the LLM with tools
  let finalText = '';
  let createdApptId: string | undefined;
  // DEF-006: `phoneNumber` identifica al paciente. Se conserva enmascarado para poder
  // correlacionar una incidencia sin exponer el número en logs ni en Sentry.
  console.log('[agent] Starting LLM call', {
    shopId, phone: redactPhone(phoneNumber), modelId, msgs: messages.length,
  });
  const attempt = (m: LanguageModel, timeout?: { totalMs: number; stepMs?: number }, correction = '') => {
    toolCtx = newToolContext();
    effects = { pending: 0, done: [] };
    const tools = buildTools(toolCtx);
    return generateText({
      model: m,
      system: systemPrompt + timeNote + correction,
      messages,
      // En modo de aprobación las herramientas solo proponen: repetir el turno es inocuo.
      tools: toolCtx.proposed ? tools : trackEffects(tools, effects),
      stopWhen: stepCountIs(MAX_STEPS),
      ...(timeout ? { timeout } : {}),
      // Nota: gpt-5.4-mini es un reasoning model; no acepta `temperature`.
    });
  };
  // Tocó una hora de la lista, o la escribió: si ya está todo elegido, el resumen sale
  // directo, sin pasar por el modelo. Si esa hora no está libre, lo resuelve él.
  let shownDirectly = false;
  let timeNote = '';
  const tapped = verifiedAction?.type === 'slot_selected' && scratch.lastSlotsOffered?.includes(verifiedAction.value)
    ? verifiedAction.value : undefined;
  const wanted = tapped ?? (verifiedAction ? undefined : saidTime(message));
  if (wanted && scratch.serviceConfirmedByClient && scratch.lastSlotsDate) {
    toolCtx = newToolContext();
    const shown = await (buildTools(toolCtx) as any).present_confirmation
      .execute({ dateTime: `${scratch.lastSlotsDate}T${wanted}:00` })
      .catch(() => null);
    shownDirectly = shown?.ok === true && (!!tapped || onlyAsksForTime(message));
    if (shown?.ok || shown?.error === 'slot_not_available') {
      timeNote = `\n\n# HORA QUE MENCIONA\n${wanted} del ${scratch.lastSlotsDate}: ${shown.ok ? 'LIBRE' : 'NO DISPONIBLE'} en la agenda ahora mismo.`;
    }
  }
  /** ¿El texto da por hecha una cita que no está en la agenda? */
  const claimsMissingBooking = async (text: string | undefined): Promise<boolean> => {
    if (!text || toolCtx.pendingInteractive || !CLAIMS_BOOKING.test(text)) return false;
    if (toolCtx.proposed?.some((a) => a.type === 'create')) return false;
    const active = await db.appointment.findMany({
      where: { shopId, clientWhatsApp: phoneNumber, status: { in: ['SCHEDULED', 'CONFIRMED'] }, startTime: { gt: new Date() } },
      select: { startTime: true },
    });
    const times = text.match(/\b\d{1,2}:\d{2}\b/g);
    if (active.length === 0) return true;
    if (!times) return false;
    const real = active.flatMap(({ startTime }) => {
      const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: ctx.shopTimezone, hour: '2-digit', minute: '2-digit' }).format(startTime).split(':');
      return [`${Number(h)}:${m}`, `${h}:${m}`, `${Number(h) % 12 || 12}:${m}`, `${String(Number(h) % 12 || 12).padStart(2, '0')}:${m}`];
    });
    return !times.some((t) => real.includes(t));
  };
  let falseClaim = false;

  if (!shownDirectly) try {
    const backup = fallbackModel();
    let result = await attempt(model, backup ? PRIMARY_TIMEOUT : undefined).catch(async (err: any) => {
      // Con algo ya hecho —o a medias— no se repite: podría reservar dos veces.
      if (!backup || effects.pending > 0 || effects.done.length > 0) throw err;
      console.warn('[agent] El proveedor principal falló; responde el suplente', { shopId, fallback: backup.id, error: err?.message });
      // La clínica sigue atendida, así que no se le abre un incidente; lo ve administración.
      reportFallbackUsed(shopId, backup.id, err);
      return attempt(backup.model, FALLBACK_TIMEOUT);
    });

    // Decir «cita confirmada» sin haberla guardado es el peor fallo posible: el paciente se
    // presenta y no hay nada. Se comprueba contra la agenda, no contra lo que diga el modelo.
    if (await claimsMissingBooking(result.text)) {
      console.warn('[agent] Dijo que había cita y no existe', { shopId, phone: redactPhone(phoneNumber) });
      if (effects.done.length === 0 && effects.pending === 0) {
        result = await attempt(model, backup ? PRIMARY_TIMEOUT : undefined, NOT_BOOKED_NOTE);
      }
      falseClaim = await claimsMissingBooking(result.text);
    }

    // Una respuesta correcta cierra el incidente «el asistente no responde», si lo había.
    db.channelIncident
      .updateMany({
        where: { shopId, cause: 'assistant_unavailable', resolvedAt: null },
        data: { resolvedAt: new Date(), resolvedBy: 'El asistente volvió a generar una respuesta.' },
      })
      .catch(() => null);

    console.log('[agent] LLM done', {
      steps: result.steps?.length ?? 0,
      textLength: result.text?.length ?? 0,
      hasInteractive: !!toolCtx.pendingInteractive,
    });
    finalText = falseClaim ? NOT_BOOKED_REPLY : (result.text || '').trim();
    // AI SDK concatena el texto de cada step. Si el LLM emite el mismo texto
    // dos veces (saludo en step 1 + repetición en step 2), aparece duplicado.
    // Detectar y deduplicar mitades idénticas.
    const half = finalText.length / 2;
    if (
      finalText.length > 30 &&
      finalText.length % 2 === 0 &&
      finalText.slice(0, half) === finalText.slice(half)
    ) {
      finalText = finalText.slice(0, half).trim();
    }

    // If a create_appointment tool ran successfully, surface its id for the webhook.
    // Also log any tool that returned ok:false so we can diagnose silent failures.
    for (const step of result.steps ?? []) {
      for (const tc of step.toolResults ?? []) {
        const r = tc.output as any;
        if (tc.toolName === 'create_appointment' && r?.ok && r?.appointmentId) {
          createdApptId = r.appointmentId;
        }
        if (r && r.ok === false) {
          console.warn('[agent] Tool rejected', {
            tool: tc.toolName,
            error: r.error,
            message: r.message,
          });
        }
      }
    }
  } catch (err: any) {
    console.error('[agent] generateText failed:', err?.message);
    // Que el fallo no pase en silencio: el paciente recibe una disculpa, pero la clínica
    // tiene que saber que el asistente no está contestando.
    await reportAssistantFailure(shopId, err).catch((e) =>
      console.error('[agent] No se pudo abrir el incidente:', e?.message),
    );
    // Si la cita ya se guardó, pedir que lo repita llevaría a reservar dos veces.
    const done = doneReply(effects);
    if (!done) {
      return {
        message: effects.pending > 0
          ? 'Disculpa, tuve un problema técnico y no sé si tu cita se ha guardado. Antes de repetirlo, pregúntame «¿qué citas tengo?».'
          : 'Disculpa, tuve un problema técnico al procesar tu mensaje. ¿Me lo puedes repetir en un momento?',
      };
    }
    finalText = done;
    toolCtx.pendingInteractive = null;
    createdApptId = effects.done.find((e) => e.appointmentId)?.appointmentId;
  }

  // A veces el modelo escribe la llamada a la herramienta como si fuera texto.
  finalText = sayHorario(finalText.replace(/\{\s*"[^{}]*\}/g, '').trim());

  if (ctx.clientPreferredAddress === 'usted') finalText = finalText.replace(/\bTe esperamos\b/g, 'Le esperamos').replace(/\bte esperamos\b/g, 'le esperamos');

  // «Lo consulto con el equipo» tiene que ser verdad: si no avisó a nadie, avisa el sistema.
  if (!toolCtx.proposed && !toolCtx.teamNotified && /consult\w*\b[^.?!]{0,30}\bequipo\b/i.test(finalText)) {
    await notePatientQuestion(toolCtx, null);
  }

  // 8. If a UI tool fired, the orchestrator returns it instead of the text.
  // The `bodyText` inside the interactive IS the message; we don't send
  // additional text in the same turn.
  let interactive = toolCtx.pendingInteractive;
  // If the model finished without writing any text and without firing a UI
  // tool, but DID make data tool calls (e.g. find_available_slots), surface
  // the most useful piece we can from the scratch state so the client gets
  // something coherent — NEVER fall back to a generic "no supe responder".
  let responseText: string;
  if (interactive && (interactive.kind === 'list' || interactive.kind === 'buttons')) {
    responseText = interactive.bodyText;
  } else if (interactive && interactive.kind === 'location') {
    // Location messages render as a native map pin — no text needed alongside.
    responseText = finalText || `${interactive.name ?? ''}${interactive.address ? '\n' + interactive.address : ''}`.trim() || 'Aquí tienes la ubicación.';
  } else if (finalText) {
    responseText = finalText;
  } else if (toolCtx.scratch.lastSlotsOffered && toolCtx.scratch.lastSlotsOffered.length > 0) {
    const sample = toolCtx.scratch.lastSlotsOffered.slice(0, 5).join(', ');
    responseText = `Tengo estos horarios disponibles${ctx.todayDate ? '' : ''}: ${sample}. ¿Cuál te queda mejor?`;
  } else {
    responseText = '¿En qué te puedo ayudar? Puedo agendarte una cita, decirte servicios y precios, o consultar tu próxima cita.';
  }

  // AI Act art. 50.1: el primer mensaje siempre dice que es una IA, lo escriba o no el modelo.
  if (mustDisclose) {
    // Un pin de mapa no lleva texto: el aviso se perdería. Ese primer mensaje va escrito.
    if (interactive?.kind === 'location') {
      responseText = [
        responseText,
        interactive.address && !responseText.includes(interactive.address) ? interactive.address : null,
        `https://maps.google.com/?q=${interactive.latitude},${interactive.longitude}`,
      ].filter(Boolean).join('\n');
      interactive = null;
    }
    responseText = withOpeningDisclosure(responseText, ctx.shopName);
  }

  // Modo de aprobación: ni el estado ni la respuesta se dan por hechos hasta que alguien
  // la apruebe (lib/inbox/drafts.ts). El mensaje del paciente ya quedó guardado arriba.
  if (toolCtx.proposed) {
    return {
      message: responseText,
      interactive: interactive ?? undefined,
      draft: { state: toolCtx.scratch, actions: toolCtx.proposed },
    };
  }

  // 9. Persist scratch back to conversation so the next turn inherits collected fields
  const stateToSave = {
    phase: 'agent', // marker so old phase-machine code (if still around) doesn't interfere
    collected: toolCtx.scratch,
    updatedAt: new Date().toISOString(),
  };

  await db.whatsAppConversation
    .upsert({
      where: { phoneNumber_shopId: { phoneNumber, shopId } },
      update: {
        phase: 'agent',
        stateJson: JSON.stringify(stateToSave),
        lastActivityAt: new Date(),
      },
      create: {
        shopId,
        phoneNumber,
        phase: 'agent',
        stateJson: JSON.stringify(stateToSave),
        controlMode: 'BOT',
      },
    })
    .catch(err => console.error('[agent] Failed to persist conversation state:', err));

  // 10. Persist assistant turn in chat history (fire-and-forget)
  db.chatHistory
    .create({
      data: {
        shopId,
        phoneNumber,
        role: 'assistant',
        content: responseText,
        source: 'agent',
        clientId: ctx.clientId ?? null,
      },
    })
    .catch(err => console.error('[agent] Failed to persist assistant message:', err));

  return {
    message: responseText,
    interactive: interactive ?? undefined,
    appointmentCreated: !!createdApptId,
    appointmentId: createdApptId,
  };
}

/** Lo que el modelo debe saber del borrador que el paciente todavía no ha recibido. */
function unseenDraftNote(prior: { body: string; labels: string[] }): string {
  return [
    '\n\n# RESPUESTA PENDIENTE',
    'Preparaste esta respuesta, pero el paciente NO ha visto nada de ella y la que escribas ahora la sustituye:',
    JSON.stringify(prior.body),
    ...(prior.labels.length
      ? [
          'También ibas a hacer lo siguiente, y NO está hecho:',
          ...prior.labels.map((l) => `- ${l}`),
          'Si el paciente no ha cambiado de idea, vuelve a llamar a las mismas herramientas en este turno.',
        ]
      : []),
    'Incluye en tu respuesta lo que siga haciendo falta de la anterior.',
  ].join('\n');
}

/**
 * Abre (o suma una ocurrencia a) el incidente «el asistente no responde». El detalle
 * técnico es corto y sin datos del paciente: lo leerá soporte, no la clínica.
 */
async function reportAssistantFailure(shopId: string, err: any): Promise<void> {
  const { openIncident } = await import('@/lib/whatsapp/connection-health');
  const status = err?.statusCode ?? err?.status ?? err?.lastError?.statusCode;
  const detail = status === 401 || /api key/i.test(String(err?.message ?? ''))
    ? 'El proveedor de IA rechazó la clave de acceso (401).'
    : `Fallo del proveedor de IA${status ? ` (${status})` : ''}.`;
  await openIncident(db as never, { shopId }, { cause: 'assistant_unavailable', severity: 'critical', detail });
}

/** El proveedor principal cayó y contestó el suplente. Solo para administración. */
function reportFallbackUsed(shopId: string, fallback: string, err: any): void {
  const status = err?.statusCode ?? err?.lastError?.statusCode ?? null;
  import('@/lib/system-log')
    .then(({ SystemLog }) => SystemLog.warn('ai_fallback_used', {
      shopId, message: `Respondió ${fallback}: el proveedor principal falló${status ? ` (${status})` : ''}.`,
    }))
    .catch(() => null);
}
