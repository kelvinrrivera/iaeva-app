import { db } from '@/lib/database';
import { evaluateHandoffControl } from '@/lib/whatsapp/handoff-control';
import { notifyOwnerSentimentEscalation } from './owner-notifier';
import { hasServiceAccess } from '@/lib/billing/access';

export type BotDecision =
    | { allowed: true }
    | { allowed: false; reason: 'no_subscription' | 'human_control' | 'paused' | 'schedule_disabled' | 'schedule_off_hours' | 'schedule_business_hours' | 'schedule_custom'; courtesyReply?: string | null };

const TAKEOVER_TTL_HOURS = 24;

interface CustomWindow { day: number; start: string; end: string }

/**
 * Get the day-of-week (0=Sun..6=Sat) and HH:mm for a given timezone.
 */
function nowInShopTz(tz: string): { dayOfWeek: number; hhmm: string } {
    const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });
    const parts = fmt.formatToParts(new Date());
    const weekday = parts.find(p => p.type === 'weekday')?.value || 'Sun';
    const hour = parts.find(p => p.type === 'hour')?.value || '00';
    const minute = parts.find(p => p.type === 'minute')?.value || '00';
    const days: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return { dayOfWeek: days[weekday] ?? 0, hhmm: `${hour === '24' ? '00' : hour}:${minute}` };
}

function inWindow(now: { dayOfWeek: number; hhmm: string }, win: { day: number; start: string; end: string }): boolean {
    if (win.day !== now.dayOfWeek) return false;
    if (win.start <= win.end) return now.hhmm >= win.start && now.hhmm <= win.end;
    // wrap-around (e.g. 22:00 → 06:00)
    return now.hhmm >= win.start || now.hhmm <= win.end;
}

/**
 * Decide whether the bot is allowed to respond right now for a given conversation.
 * Priority:
 *   0. La clínica no tiene servicio (sin tarjeta, cancelada, impagada) → block
 *   1. Human took over and TTL not expired → block
 *   2. Bot schedule says we're in a silent window → block (with optional courtesy reply)
 *   3. Otherwise → allow
 */
export async function shouldBotRespond(
    shopId: string,
    conversationId: string | null
): Promise<BotDecision> {
    // Sin suscripción válida el asistente no contesta. Sin respuesta de cortesía: el
    // mensaje queda en la bandeja y lo ve la clínica cuando entra.
    const billing = await db.shop.findUnique({
        where: { id: shopId },
        select: { subscriptionStatus: true, trialEnd: true, stripeSubscriptionId: true },
    });
    if (billing && !hasServiceAccess(billing)) {
        return { allowed: false, reason: 'no_subscription' };
    }

    // DEF-020 / AI-04: el temporizador NO devuelve el control si hay gestión activa.
    //
    // Antes bastaba con que `botResumesAt` venciera para que el bot retomara, aunque una
    // persona siguiera atendiendo: el bot volvía a intervenir en mitad del diálogo,
    // contradiciendo o repitiendo lo que la recepcionista acababa de decir.
    //
    // `evaluateHandoffControl` distingue gestión activa (responsable asignado o actividad
    // humana reciente) de una pausa abandonada, que sí puede retomarse — si no, el
    // paciente se quedaría sin respuesta de nadie.
    if (conversationId) {
        const conv = await db.whatsAppConversation.findUnique({
            where: { id: conversationId },
            select: {
                controlMode: true,
                botResumesAt: true,
                humanTakerId: true,
                humanTookOverAt: true,
            },
        });

        if (conv) {
            // T37: un traspaso **aceptado** es gestión activa aunque el temporizador haya
            // vencido y la persona no haya escrito todavía. Se consulta `accepted` y no
            // `assigned` a propósito: una alerta que nadie miró no debe silenciar al bot,
            // porque entonces el paciente no recibiría respuesta de nadie.
            const acceptedHandoffs = await db.handoffTask.count({
                where: { shopId, conversationId, status: 'accepted' },
            });

            const decision = evaluateHandoffControl(
                {
                    controlMode: conv.controlMode,
                    botResumesAt: conv.botResumesAt,
                    humanTakerId: conv.humanTakerId,
                },
                {
                    now: new Date(),
                    lastHumanMessageAt: conv.humanTookOverAt,
                    hasAcceptedHandoff: acceptedHandoffs > 0,
                },
            );

            if (!decision.allowed) {
                return {
                    allowed: false,
                    reason: decision.reason === 'paused' ? 'paused' : 'human_control',
                };
            }
        }
    }

    // Shop-level schedule
    const shop = await db.shop.findUnique({
        where: { id: shopId },
        select: {
            timezone: true,
            botSchedule: true,
            hours: { select: { dayOfWeek: true, startTime: true, endTime: true } },
        },
    });
    if (!shop) return { allowed: true };

    const sched = shop.botSchedule;
    if (!sched || sched.mode === 'ALWAYS') return { allowed: true };

    const courtesyReply =
        sched.closedAutoReplyEnabled && sched.closedAutoReply ? sched.closedAutoReply : null;

    if (sched.mode === 'DISABLED') {
        return { allowed: false, reason: 'schedule_disabled', courtesyReply };
    }

    const now = nowInShopTz(shop.timezone || 'America/Santo_Domingo');

    if (sched.mode === 'CUSTOM') {
        const windows = (sched.customWindows as CustomWindow[] | null) || [];
        const isOpen = windows.some(w => inWindow(now, w));
        return isOpen ? { allowed: true } : { allowed: false, reason: 'schedule_custom', courtesyReply };
    }

    // BUSINESS_HOURS / OFF_HOURS — read shop opening hours
    const todayHours = (shop.hours || []).filter(h => h.dayOfWeek === now.dayOfWeek);
    const shopIsOpen = todayHours.some(h => inWindow(now, { day: now.dayOfWeek, start: h.startTime, end: h.endTime }));

    if (sched.mode === 'BUSINESS_HOURS') {
        return shopIsOpen ? { allowed: true } : { allowed: false, reason: 'schedule_business_hours', courtesyReply };
    }
    if (sched.mode === 'OFF_HOURS') {
        return !shopIsOpen ? { allowed: true } : { allowed: false, reason: 'schedule_off_hours', courtesyReply };
    }

    return { allowed: true };
}

/**
 * Mark a conversation as taken over by a human.
 * Sets botResumesAt to now + TTL hours.
 */
export async function markHumanTakeover(
    shopId: string,
    phoneNumber: string,
    reason: string,
    humanTakerId?: string
): Promise<void> {
    const resumesAt = new Date(Date.now() + TAKEOVER_TTL_HOURS * 60 * 60 * 1000);
    await db.whatsAppConversation.upsert({
        where: { phoneNumber_shopId: { phoneNumber, shopId } },
        update: {
            controlMode: 'HUMAN',
            humanTookOverAt: new Date(),
            humanTakerId: humanTakerId || null,
            botResumesAt: resumesAt,
            takeoverReason: reason,
        },
        create: {
            shopId,
            phoneNumber,
            phase: 'human',
            stateJson: '{}',
            controlMode: 'HUMAN',
            humanTookOverAt: new Date(),
            humanTakerId: humanTakerId || null,
            botResumesAt: resumesAt,
            takeoverReason: reason,
        },
    });

    // Alguien contestó desde el móvil de la clínica: el borrador del asistente ya no vale.
    if (reason === 'manual_reply') {
        const { supersedeDrafts } = await import('@/lib/inbox/drafts');
        const conv = await db.whatsAppConversation.findUnique({
            where: { phoneNumber_shopId: { phoneNumber, shopId } },
            select: { id: true },
        });
        if (conv) await supersedeDrafts(db as never, shopId, conv.id);
    }

    if (reason === 'sentiment') {
        notifyOwnerSentimentEscalation({ shopId, clientPhone: phoneNumber }).catch((err) =>
            console.error('[owner-notifier] sentiment escalation error:', err)
        );
    }
}

/**
 * Hand control back to the bot for a conversation.
 */
export async function returnControlToBot(shopId: string, phoneNumber: string): Promise<void> {
    await db.whatsAppConversation.updateMany({
        where: { shopId, phoneNumber },
        data: {
            controlMode: 'BOT',
            botResumesAt: null,
            takeoverReason: null,
        },
    });
}

/**
 * Petición explícita de hablar con una persona.
 *
 * Antes bastaba con que el texto contuviera «persona» o «agente»: «la cita es para otra
 * persona» dejaba al paciente sin asistente durante 24 horas. Ahora hace falta pedirlo. Lo
 * que no encaje aquí lo sigue pudiendo derivar el asistente con `escalate_to_human`.
 *
 * «¿Eres un bot?» no está: esa pregunta tiene una respuesta obligatoria (`asksIfHuman`) que
 * escalar impedía dar.
 */
const SOMEONE = '(?:una? |el |la |algun |alguna )?(?:persona(?: (?:real|de verdad|humana))?|humano|humana|ser humano|agente|asesora?|operadora?|recepcionista|recepcion|alguien)';
const HUMAN_REQUEST = [
  new RegExp(`\\b(?:hablar|hablo|hable|comunicarme|contactar) con ${SOMEONE}\\b`),
  new RegExp(`\\b(?:pasame|paseme|pasenme|ponme|pongame|comunicame|comuniqueme|transfiereme) (?:a |con )`),
  new RegExp(`\\b(?:quiero|quisiera|necesito|prefiero|dame|deme) (?:a |con )?${SOMEONE}\\b(?! (?:para|que sepa))`),
  new RegExp(`\\b(?:atienda|atender|atiende|conteste|contestar|responda|llame|llamar) ${SOMEONE}\\b`),
  /^\W*(?:una )?(?:persona|humano|humana|agente|asesora?)(?: (?:real|por favor|porfa))*\W*$/,
  /\b(?:speak|talk) (?:to|with) (?:a |an |some)?(?:real )?(?:person|human|one|agent|someone)\b/,
  /\bno quiero (?:hablar con )?(?:un |una )?(?:bot|robot|maquina)\b/,
];

export function detectsHumanRequest(text: string): boolean {
    const t = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return HUMAN_REQUEST.some((p) => p.test(t));
}

// NOTE: las detecciones por keywords/regex de "frustración" y "petición de
// profesional específico" se eliminaron — eran frágiles para español dominicano
// informal y producían falsos positivos. El LLM agent las maneja:
//   - Frustración → tool `escalate_to_human` con reason='sentiment'
//   - Profesional pedido → el LLM detecta del contexto y llama
//     `present_professional_picker` o pasa professionalId a `find_available_slots`.
