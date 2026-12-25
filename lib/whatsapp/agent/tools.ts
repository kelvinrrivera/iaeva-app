/**
 * Tools exposed to the chatbot agent. Each tool is a thin wrapper around an
 * existing capability of the app (DB, slot engine, Meta interactive UI).
 *
 * Design rules:
 * - Tools return PLAIN OBJECTS (JSON-serializable) — the LLM sees these as text.
 * - Tools NEVER throw uncaught — they always return { ok, ... } so the LLM
 *   can recover and craft a user-facing reply.
 * - Tools that present UI to the client (services, slots, confirmation) DO NOT
 *   send the message themselves. They build a structured `interactive` payload
 *   that the orchestrator returns up to the webhook, which then sends via Meta.
 *
 * The orchestrator decides when to stop: as soon as a `present_*` tool is
 * called OR the LLM produces final text, the turn ends.
 */

import { zonedTimeToInstant } from '@/lib/time/zoned';
import { tool } from 'ai';
import { z } from 'zod';
import { addMinutes, format, parseISO, isBefore, addDays } from 'date-fns';
import { es } from 'date-fns/locale';
import { db } from '@/lib/database';
import { getOptimizedSlots } from '@/lib/whatsapp/slot-optimizer';
import { markHumanTakeover } from '@/lib/whatsapp/bot-control';
import { to12h, formatHHmm, formatYMD } from '@/lib/whatsapp/time-format';
import { formatDateTime, resolveDateTimeLocale } from '@/lib/localization/datetime';
import { isSlotOverlapError } from '@/lib/booking/errors';
import { MAX_LOCATIONS, normalizeWebsite, parseCountry, parseLocations } from '@/lib/leads/demo-lead';
import { missingForPhone, saveDemoLead } from '@/lib/leads/store';
import { createBooking } from '@/lib/booking/service';
import { setAdvanceOptIn } from '@/lib/gapfill/engine';
import { cancelPatientAppointment, clearBookingScratch, propose, type ProposedAction } from './proposed-actions';
import { logToolCall } from '@/lib/tool-tracker';
import { formatMoney, formatMinorUnits } from '@/lib/localization/money';

// ──────────────────────────────────────────────────────────────────────────
// Runtime context passed to every tool handler
// ──────────────────────────────────────────────────────────────────────────

export interface ToolContext {
  shopId: string;
  phoneNumber: string;
  clientId: string | null;
  shopTimezone: string;
  /**
   * País de la clínica (T24). Decide el formato horario: RD y México usan 12 h,
   * España, Argentina, Chile y Uruguay usan 24 h.
   *
   * El **país**, no el idioma: una clínica española que atiende en inglés sigue diciendo
   * las horas en 24 h, porque es la convención del sitio donde está la cita.
   */
  shopCountry: string;
  /** T24/LOC-01: moneda de la clínica. Antes «RD$» estaba fijo en el código. */
  shopCurrency: string;
  /**
   * Collected by the orchestrator across tool calls within one turn.
   * Mutable: tools update this so the LLM sees the latest state when
   * it makes the next tool call within the same step.
   */
  scratch: ScratchState;
  /** Side-channel: tools push interactive payloads here to be returned upstream. */
  pendingInteractive: PendingInteractive | null;
  /**
   * Modo de aprobación. Si existe, las herramientas que cambian la agenda comprueban lo
   * mismo pero solo apuntan aquí lo que harían; se ejecuta cuando una persona aprueba.
   */
  proposed?: ProposedAction[];
  /** Ya pasó a una persona en este turno: no se deja una pregunta que nadie contestará. */
  escalated?: boolean;
  /** WhatsApp de IAEVA: quien reserva una demo entra en /admin/leads y sus datos son obligatorios. */
  guidedDemo?: boolean;
  /** Ya se le enseñaron las respuestas de la clínica sobre lo que preguntan. */
  faqsShown?: boolean;
  offerChecked?: boolean;
  /** Alguien del equipo sabrá de esta pregunta. */
  teamNotified?: boolean;
  /** Acaba de decir el servicio en este mensaje: no se le vuelve a preguntar. */
  serviceJustNamed?: boolean;
  /** Hora que el paciente escribió en este mensaje, HH:mm. */
  saidTime?: string;
  /** Servicios parecidos a lo que escribió: salen primero en la lista. */
  candidateServiceIds?: string[];
}

/** El paciente dijo que le da igual con quién. */
export const ANY_PROFESSIONAL = 'any';

export interface ScratchState {
  serviceId?: string;
  serviceName?: string;
  /** Precio en unidades menores (DEF-002). Formatear con `formatMinorUnits`. */
  servicePriceMinor?: number;
  serviceDuration?: number;
  /**
   * True ONLY when the client confirmed the service explicitly:
   *   - Tapped a service in present_service_picker (webhook sets it)
   *   - Wrote the service name and we matched it via lookup_service_by_name
   * The LLM CANNOT set this — find_available_slots & present_confirmation
   * refuse to run unless this is true. Prevents the model from inventing a default.
   */
  serviceConfirmedByClient?: boolean;
  dateTime?: string;        // ISO string
  professionalId?: string;
  professionalName?: string;
  lastSlotsOffered?: string[];     // HH:mm[] of slots last shown
  lastSlotsDate?: string;          // yyyy-MM-dd
  /** Todas las horas libres de ese día, en tramos: la lista solo enseña nueve. */
  lastSlotsRanges?: string;
  /** Lo último que el paciente vio para confirmar. Solo eso se puede reservar. */
  confirmShown?: string;
  /** Cita que se está moviendo: se cancela al crear la nueva, nunca antes. */
  movingAppointmentId?: string;
  /** Trato que pidió en esta conversación. */
  address?: 'usted' | 'tu';
}

/** Servicio, profesional e instante exactos de un resumen enseñado al paciente. */
export const confirmationKey = (serviceId: string, professionalId: string, start: Date): string =>
  `${serviceId}|${professionalId}|${start.toISOString()}`;

export type PendingInteractive =
  | {
      kind: 'list';
      bodyText: string;
      buttonLabel: string;
      sections: Array<{
        title: string;
        rows: Array<{ id: string; title: string; description?: string }>;
      }>;
    }
  | {
      kind: 'buttons';
      bodyText: string;
      buttons: Array<{ id: string; title: string }>;
    }
  | {
      kind: 'location';
      latitude: number;
      longitude: number;
      name?: string;
      address?: string;
    };

// ──────────────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────────────

/**
 * The LLM occasionally serializes `bodyText` as JSON (e.g. `{"bodyText":"hi"}`)
 * instead of a plain string, or concatenates a "null"/"undefined" prefix when
 * a template variable resolves to that. This unwrapper cleans both cases.
 */
/** De cara al paciente es «horario», nunca «hueco». */
export const sayHorario = (t: string): string =>
  t.replace(/\b(h)ueco(s?)\b/gi, (_m, h, plural) => `${h}orario${plural}`);

function unwrapBodyText(maybe: string): string {
  return sayHorario(plainBodyText(maybe));
}

function plainBodyText(maybe: string): string {
  let trimmed = (maybe ?? '').trim();
  if (!trimmed) return '';
  trimmed = trimmed.replace(/^(null|undefined|NaN)\s*/i, '').trim();
  if (!trimmed.startsWith('{')) return trimmed;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && typeof parsed.bodyText === 'string') {
      return parsed.bodyText.trim();
    }
  } catch {
    /* fall through */
  }
  return trimmed;
}

/**
 * Convert a `yyyy-MM-ddTHH:mm:ss` (no offset) into an absolute Date by
 * interpreting it in the shop's timezone. The LLM emits local time; we must
 * not let `parseISO` treat it as the server's UTC.
 */
/**
 * Etiqueta de fecha y hora para el paciente, en el formato de su país (T24).
 *
 * Antes se usaba `formatDateTime12h`, que forzaba 12 h y `es-DO` siempre. Para una
 * clínica española producía «2:30 PM», que a un paciente madrileño se le lee como un
 * error del sistema.
 */
function patientDateLabel(d: Date, ctx: ToolContext): string {
  return formatDateTime(
    d,
    resolveDateTimeLocale(ctx.shopCountry, ctx.shopTimezone),
  );
}

export function parseShopLocal(dateTimeLocal: string, shopTimezone: string): Date {
  // Strip any trailing Z or offset the LLM may have added — we KNOW it's local
  const local = dateTimeLocal.replace(/[Zz]$|[+-]\d{2}:?\d{2}$/, '');
  const [date, time = '00:00'] = local.split('T');
  const [h, m] = time.split(':').map(Number);
  return zonedTimeToInstant(date, h * 60 + (m || 0), shopTimezone);
}

/**
 * Resolve the professional for an operation. If the LLM did NOT pass an explicit
 * professionalId we only auto-pick if there's a single one in the shop — otherwise
 * we force the LLM to ask the client by returning an `error: 'professional_required'`.
 */
async function resolveProfessional(
  shopId: string,
  professionalId: string | undefined,
  scratchProfessionalId: string | undefined,
): Promise<
  | { ok: true; professional: { id: string; name: string | null } }
  | { ok: false; error: 'professional_not_found' | 'professional_required'; options?: Array<{ id: string; name: string }> }
> {
  const explicitId = professionalId || scratchProfessionalId;
  if (explicitId) {
    const professional = await db.professional.findFirst({ where: { id: explicitId, shopId } });
    if (!professional) return { ok: false, error: 'professional_not_found' };
    return { ok: true, professional: { id: professional.id, name: professional.name } };
  }
  const all = await db.professional.findMany({ where: { shopId }, select: { id: true, name: true } });
  if (all.length === 0) return { ok: false, error: 'professional_not_found' };
  if (all.length === 1) return { ok: true, professional: { id: all[0].id, name: all[0].name } };
  return {
    ok: false,
    error: 'professional_required',
    options: all.map(s => ({ id: s.id, name: s.name ?? '' })),
  };
}

/** Con quién puede ser: la persona pedida o, si le da igual, todo el equipo. */
async function eligibleProfessionals(ctx: ToolContext, professionalId: string | undefined) {
  if ((professionalId || ctx.scratch.professionalId) !== ANY_PROFESSIONAL) {
    const one = await resolveProfessional(ctx.shopId, professionalId, ctx.scratch.professionalId);
    return one.ok ? { ok: true as const, any: false, list: [one.professional] } : one;
  }
  const list = await db.professional.findMany({
    where: { shopId: ctx.shopId }, select: { id: true, name: true }, 
    // Primero quien tiene su horario puesto: a quien no lo tiene, la clínica aún no lo configuró.
    orderBy: [{ availability: { _count: 'desc' } }, { id: 'asc' }], take: 15,
  });
  return list.length > 0
    ? { ok: true as const, any: list.length > 1, list }
    : { ok: false as const, error: 'professional_not_found' as const };
}

/** Horarios libres de una o varias personas, sin repetir. */
async function slotsOf(shopId: string, list: Array<{ id: string }>, date: string, serviceId: string): Promise<string[]> {
  const all = await Promise.all(list.map((p) => getOptimizedSlots(shopId, p.id, date, serviceId)));
  return list.length === 1 ? all[0] : [...new Set(all.flat())].sort();
}

/** «08:00–10:30, 14:00–17:30»: horas a las que puede empezar la cita. */
function freeRanges(slots: string[]): string {
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const out: Array<[string, string]> = [];
  for (const t of [...slots].sort()) {
    const last = out.at(-1);
    if (last && min(t) - min(last[1]) <= 15) last[1] = t;
    else out.push([t, t]);
  }
  return out.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(', ');
}

/** «a las 2:30 de la tarde», «11 am», «16:00» → HH:mm. Sin mañana/tarde claro, nada. */
export function saidTime(message: string): string | undefined {
  const m = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s?m\b|p\.?\s?m\b|de la mañana|de la tarde|de la noche)?/gi;
  for (const [, hh, mm, part] of message.matchAll(m)) {
    let hour = Number(hh);
    if (hour > 23 || Number(mm ?? 0) > 59 || (!part && !(mm && hour >= 13))) continue;
    if (part && /^p|tarde|noche/i.test(part) && hour < 12) hour += 12;
    if (part && /^a/i.test(part) && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:${mm ?? '00'}`;
  }
  return undefined;
}

/** Los títulos de lista admiten 24 caracteres: se corta por palabra, no a media sílaba. */
function rowTitle(name: string): string {
  if (name.length <= 24) return name;
  const cut = name.slice(0, 23);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 8 ? cut.lastIndexOf(' ') : 23).replace(/[\s(—-]+$/, '')}…`;
}

/** «Mi mamá», «la niña»: un parentesco solo, sin nombre detrás. */
const KINSHIP = /^\s*(?:(?:mi|su|tu|la|el)\s+)?(?:mam[aá]|mami|madre|pap[aá]|papi|padre|hij[oa]|espos[oa]|marido|mujer|novi[oa]|abuel[oa]|herman[oa]|ti[oa]|sobrin[oa]|niet[oa]|niñ[oa]|suegr[oa]|amig[oa])(?:\s+de\s.*)?\s*$/i;

/** Cita activa y futura del propio paciente. */
function movableAppointment(ctx: ToolContext, id: string) {
  return db.appointment.findFirst({
    where: {
      id, shopId: ctx.shopId, clientWhatsApp: ctx.phoneNumber,
      status: { in: ['SCHEDULED', 'CONFIRMED'] }, startTime: { gt: new Date() },
    },
    select: { id: true, startTime: true },
  });
}

const plainWords = (t: string) =>
  t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{5,}/g) ?? [];

/** Respuestas aprobadas de la clínica que comparten alguna palabra con el tema. */
async function relatedFaqs(shopId: string, topic: string) {
  const wanted = new Set(plainWords(topic));
  const faqs = await db.fAQ.findMany({
    where: { shopId, status: 'approved', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    take: 20,
    select: { question: true, answer: true },
  });
  return faqs.filter((f) => plainWords(`${f.question} ${f.answer}`).some((w) => wanted.has(w))).slice(0, 3);
}

/**
 * El asistente dice «lo consulto con el equipo»: el equipo tiene que enterarse. Un pendiente
 * por conversación mientras siga abierto. `topic` ya pasó el filtro de `registerGap`.
 */
export async function notePatientQuestion(ctx: ToolContext, topic: string | null): Promise<void> {
  ctx.teamNotified = true;
  const reasonCode = 'patient_question';
  try {
    const conversation = await db.whatsAppConversation.findUnique({
      where: { phoneNumber_shopId: { phoneNumber: ctx.phoneNumber, shopId: ctx.shopId } },
      select: { id: true },
    });
    const conversationId = conversation?.id ?? null;
    const open = await db.administrativeCase.count({
      where: { shopId: ctx.shopId, conversationId, reasonCode, status: { in: ['open', 'claimed'] } },
    });
    if (open > 0) return;
    const { createCase } = await import('@/lib/cases/service');
    await createCase(db as never, { shopId: ctx.shopId, actorId: 'system:whatsapp' }, {
      type: 'admin_question',
      reasonCode,
      conversationId,
      nextAction: `Un paciente preguntó algo que el asistente no sabe${topic ? `: ${topic.slice(0, 160)}` : ''}. Espera tu respuesta en la bandeja.`,
    });
  } catch (e: any) {
    console.error('[agent] No se pudo avisar al equipo de la pregunta:', e?.message);
  }
}

// ──────────────────────────────────────────────────────────────────────────
// Tool definitions
// ──────────────────────────────────────────────────────────────────────────

/** Solo en el WhatsApp de IAEVA: apunta la clínica de quien pide una demo. */
function saveClinicDetailsTool(ctx: ToolContext) {
  return tool({
    description:
      'Guarda los datos de la clínica de quien quiere una demo. Llámala en cuanto te dé cualquiera de ellos, solo con lo que haya dicho: no inventes ninguno. Devuelve los que faltan.',
    inputSchema: z.object({
      clinicName: z.string().optional().describe('Nombre de la clínica o del grupo.'),
      locations: z.number().int().optional().describe('Número de sucursales. Una sola clínica = 1.'),
      website: z.string().optional().describe('Web de la clínica o del grupo, tal como la escribió.'),
      noWebsite: z.boolean().optional().describe('true solo si dijo que no tiene web.'),
      currentSystem: z.string().optional().describe('Programa con el que gestiona hoy la clínica. También vale «Excel», «papel» o «ninguno».'),
      country: z.string().optional().describe('País de la clínica en código de dos letras (DO, MX, ES…), solo si lo dijo. Si no, se saca del teléfono.'),
    }),
    execute: async (input) => {
      const text = (v: string | undefined) => v?.trim().slice(0, 160) || undefined;
      const website = input.website ? normalizeWebsite(input.website) : undefined;
      if (website === null) return { ok: false, error: 'invalid_website', message: 'Eso no parece una dirección web. Pídesela otra vez, por ejemplo clinicasol.com.' };
      const locations = input.locations === undefined ? undefined : parseLocations(input.locations);
      if (locations === null) return { ok: false, error: 'invalid_locations', message: `El número de sucursales va de 1 a ${MAX_LOCATIONS}.` };
      await saveDemoLead(db, {
        phone: ctx.phoneNumber,
        source: 'whatsapp',
        details: {
          clinicName: text(input.clinicName),
          locations,
          website: website ?? (input.noWebsite ? null : undefined),
          noWebsite: website ? false : input.noWebsite || undefined,
          currentSystem: text(input.currentSystem),
          country: parseCountry(input.country) ?? undefined,
        },
      });
      return { ok: true, missing: await missingForPhone(db, ctx.phoneNumber) };
    },
  });
}

export function buildTools(ctx: ToolContext) {
  const baseTools = {
    /**
     * Registrar una laguna de conocimiento (T40).
     *
     * El modelo **declara** que no supo responder algo administrativo. Se eligió una
     * herramienta explícita en vez de detectarlo por el texto de la respuesta: adivinar
     * «esto suena a que no sabía» produce falsos positivos que llenan de ruido la cola
     * de revisión, y falsos negativos que la dejan vacía.
     *
     * Lo que se guarda es el **tema reformulado**, nunca el mensaje del paciente. Ese
     * texto es un dato de salud, y `registerGap` lo rechaza si parece una conversación.
     */
    report_knowledge_gap: tool({
      description:
        'Úsala cuando el cliente pregunte algo ADMINISTRATIVO que no puedes responder ' +
        'con la información que tienes (horarios, precios, seguros, ubicación, formas ' +
        'de pago, políticas). Sirve para que el equipo añada esa información después. ' +
        'NO la uses para preguntas clínicas ni para temas que ya sabes responder. ' +
        'Después de llamarla, dile al cliente que vas a consultarlo con el equipo.',
      inputSchema: z.object({
        topic: z
          .string()
          .describe(
            'El tema EN TERCERA PERSONA y sin datos del cliente. Ej: "precio de ' +
            'ortodoncia invisible", "si aceptan ARS Mapfre", "si hay parqueo". ' +
            'NUNCA copies el mensaje del cliente ni incluyas su nombre o teléfono.',
          ),
      }),
      execute: async ({ topic }) => {
        if (/descuento|rebaja|oferta|promoci|gratis|precio especial/i.test(topic)) {
          return {
            ok: false,
            error: 'price_is_fixed',
            message: 'No hay nada que consultar: el precio es el del catálogo. Dile con amabilidad que no puedes ofrecer descuentos y NO digas que lo consultas.',
          };
        }
        // «Precio de bótox» cuando no hacen bótox no es una duda: es que no lo ofrecen.
        if (!ctx.offerChecked && /precio|coste|costo|cu[aá]nto|ofrec|si hacen|realizan/i.test(topic)) {
          const names = await db.service.findMany({ where: { shopId: ctx.shopId, isActive: true }, select: { name: true } });
          const offered = new Set(names.flatMap((n) => plainWords(n.name)));
          if (!plainWords(topic).some((w) => offered.has(w))) {
            ctx.offerChecked = true;
            return {
              ok: false,
              error: 'maybe_not_offered',
              message: 'No está entre los servicios de la clínica. Si es un tratamiento, di claramente que no lo ofrecen y NO digas que consultas su precio. Solo si no es un tratamiento, repite la llamada.',
            };
          }
        }
        // El modelo a veces dice que no sabe algo que la clínica ya respondió.
        if (!ctx.faqsShown) {
          const related = await relatedFaqs(ctx.shopId, topic);
          if (related.length > 0) {
            ctx.faqsShown = true;
            return {
              ok: false,
              error: 'maybe_already_answered',
              answers: related,
              message: 'La clínica ya tiene esto escrito. Si ahí está la respuesta, dásela y NO digas que lo consultas. Solo si de verdad no la responde, repite la llamada.',
            };
          }
        }
        const { registerGap } = await import('@/lib/knowledge/proposals');
        const r = await registerGap(db as never, { shopId: ctx.shopId }, { topic });

        if (!r.ok) {
          // El motivo más frecuente es que el modelo copió el mensaje del paciente. Se le
          // explica para que reformule, en vez de dejarlo registrado.
          return {
            ok: false,
            error: r.code,
            message:
              r.code === 'LOOKS_LIKE_PATIENT_TEXT'
                ? 'Ese texto parece el mensaje del cliente. Reformúlalo como un tema ' +
                  'corto en tercera persona, sin datos personales.'
                : r.detail,
          };
        }

        await notePatientQuestion(ctx, topic.trim());
        return {
          ok: true,
          message:
            'Anotado para el equipo. Dile al cliente que lo vas a consultar y que le ' +
            'confirmas, sin prometer un plazo concreto.',
        };
      },
    }),

    /**
     * Look up real availability for a service on a given date.
     * Updates scratch.lastSlotsOffered so subsequent tool calls know what was shown.
     */
    find_available_slots: tool({
      description:
        'Devuelve los horarios disponibles para un SERVICIO específico en una FECHA específica. SOLO úsalo cuando el cliente ya te dijo (o tocó) qué servicio quiere Y qué día. Si falta cualquiera de los dos, NO llames a esta tool: usa `present_service_picker` primero. Si el cliente mencionó una hora preferida ("a las 4", "en la tarde", "por la mañana"), PÁSALA en `preferredTime` para que los slots cercanos aparezcan primero.',
      inputSchema: z.object({
        serviceId: z.string().describe('ID exacto del servicio elegido por el cliente. NUNCA inventes uno.'),
        date: z
          .string()
          .describe('Fecha en formato yyyy-MM-dd. Calcúlala basándote en "hoy" del prompt.'),
        professionalId: z
          .string()
          .optional()
          .describe('ID del profesional si el cliente pidió a alguien específico (opcional si solo hay uno). "any" si dijo que le da igual con quién.'),
        preferredTime: z
          .string()
          .optional()
          .describe('Hora aproximada que pidió el cliente, formato HH:mm 24h. Ej: "16:00" si dijo "a las 4 PM" o "a las 4 de la tarde". Si dijo "tarde" usa "14:00", "mañana" usa "10:00", "noche" usa "17:00". Si no pidió hora, omite este campo.'),
      }),
      execute: async ({ serviceId, date, professionalId, preferredTime: passedTime }) => {
        const preferredTime = passedTime ?? ctx.saidTime;
        try {
          // HARD GUARD: refuse to search for slots unless the client has actually
          // confirmed a service. This prevents the LLM from inventing a default.
          if (!ctx.scratch.serviceConfirmedByClient || ctx.scratch.serviceId !== serviceId) {
            return {
              ok: false,
              error: 'service_not_confirmed_by_client',
              message:
                'El cliente NO ha confirmado todavía qué servicio quiere. NO pases serviceId por tu cuenta. Llama a `present_service_picker` para que el cliente elija. Solo después de que toque uno (verás "[ACCIÓN DEL CLIENTE] Eligió el servicio...") podrás llamar find_available_slots.',
            };
          }

          const service = await db.service.findFirst({
            where: { id: serviceId, shopId: ctx.shopId, isActive: true },
            select: { id: true, name: true, priceMinor: true, duration: true },
          });
          if (!service) return { ok: false, error: 'service_not_found' };

          // Guard: refuse dates in the past
          const dateObj = parseISO(`${date}T23:59:59`);
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          if (isBefore(dateObj, today)) {
            return { ok: false, error: 'date_in_past', message: 'Esa fecha ya pasó. Usa hoy o cualquier día futuro.' };
          }

          const who = await eligibleProfessionals(ctx, professionalId);
          if (!who.ok) return who;
          const professional = who.any ? { id: ANY_PROFESSIONAL, name: 'cualquiera del equipo' } : who.list[0];

          const slots = await slotsOf(ctx.shopId, who.list, date, service.id);

          // Filter past slots if the date is today — compare in the shop's TZ,
          // not the server's UTC (otherwise night-time in Asia hits "tomorrow" in UTC).
          const now = new Date();
          const todayStr = formatYMD(now, ctx.shopTimezone);
          let filtered = slots;
          if (date === todayStr) {
            const nowHHMM = formatHHmm(now, ctx.shopTimezone);
            filtered = slots.filter(s => s > nowHHMM);
          }

          // If the client expressed a preferred time, reorder by PROXIMITY to that
          // hour first. Top 9 will be the 9 closest. This avoids the case where
          // the optimizer's "best for business" slots hide what the client actually asked for.
          if (preferredTime && /^\d{2}:\d{2}$/.test(preferredTime)) {
            const [ph, pm] = preferredTime.split(':').map(Number);
            const targetMin = ph * 60 + pm;
            filtered = [...filtered].sort((a, b) => {
              const [ah, am] = a.split(':').map(Number);
              const [bh, bm] = b.split(':').map(Number);
              return Math.abs(ah * 60 + am - targetMin) - Math.abs(bh * 60 + bm - targetMin);
            });
          }

          ctx.scratch.serviceId = service.id;
          ctx.scratch.serviceName = service.name;
          ctx.scratch.servicePriceMinor = service.priceMinor;
          ctx.scratch.serviceDuration = service.duration;
          ctx.scratch.professionalId = professional.id;
          ctx.scratch.professionalName = professional.name || undefined;
          ctx.scratch.lastSlotsOffered = filtered.slice(0, 9);
          ctx.scratch.lastSlotsDate = date;
          ctx.scratch.lastSlotsRanges = freeRanges(filtered);
          const hidden = filtered.length - 9;

          return {
            ok: true,
            ...(preferredTime ? { requestedTime: preferredTime, requestedTimeAvailable: filtered.includes(preferredTime) } : {}),
            ...(hidden > 0
              ? { note: `Hay ${hidden} horarios más ese día que no están en esta lista: mira allFree antes de decir que una hora no está. Para enseñar otras, vuelve a llamar con preferredTime.` }
              : {}),
            service: { id: service.id, name: service.name, price: service.priceMinor || null, duration: service.duration },
            professional: { id: professional.id, name: professional.name },
            date,
            dateLabel: format(parseISO(`${date}T12:00:00`), "EEEE d 'de' MMMM", { locale: es }),
            slots: filtered.slice(0, 9),
            allFree: ctx.scratch.lastSlotsRanges,
            totalAvailable: filtered.length,
          };
        } catch (err: any) {
          return { ok: false, error: 'find_slots_failed', details: err?.message };
        }
      },
    }),

    /**
     * Sweep the next N days looking for the first day with any availability.
     */
    find_next_available: tool({
      description:
        'Barre los próximos 7 días buscando el primer día con horarios disponibles para un servicio. Úsalo solo cuando el cliente pide "el próximo horario" SIN especificar día.',
      inputSchema: z.object({
        serviceId: z.string().describe('ID del servicio (de la lista oficial)'),
        professionalId: z.string().optional(),
      }),
      execute: async ({ serviceId, professionalId }) => {
        try {
          if (!ctx.scratch.serviceConfirmedByClient || ctx.scratch.serviceId !== serviceId) {
            return {
              ok: false,
              error: 'service_not_confirmed_by_client',
              message:
                'El cliente NO ha confirmado servicio. Llama a `present_service_picker` primero. NO inventes un serviceId.',
            };
          }
          const service = await db.service.findFirst({
            where: { id: serviceId, shopId: ctx.shopId, isActive: true },
            select: { id: true, name: true, priceMinor: true, duration: true },
          });
          if (!service) return { ok: false, error: 'service_not_found' };

          const who = await eligibleProfessionals(ctx, professionalId);
          if (!who.ok) return who;
          const professional = who.any ? { id: ANY_PROFESSIONAL, name: 'cualquiera del equipo' } : who.list[0];

          const today = new Date();
          // Compare in shop's timezone, not server's UTC
          const nowHHMM = formatHHmm(today, ctx.shopTimezone);
          const todayStr = formatYMD(today, ctx.shopTimezone);
          for (let offset = 0; offset < 7; offset++) {
            const d = addDays(today, offset);
            const dateStr = formatYMD(d, ctx.shopTimezone);
            let slots = await slotsOf(ctx.shopId, who.list, dateStr, service.id);
            if (dateStr === todayStr) {
              slots = slots.filter(s => s > nowHHMM);
            }
            if (slots.length > 0) {
              ctx.scratch.serviceId = service.id;
              ctx.scratch.serviceName = service.name;
              ctx.scratch.servicePriceMinor = service.priceMinor;
              ctx.scratch.serviceDuration = service.duration;
              ctx.scratch.professionalId = professional.id;
              ctx.scratch.professionalName = professional.name || undefined;
              ctx.scratch.lastSlotsOffered = slots.slice(0, 9);
              ctx.scratch.lastSlotsDate = dateStr;
              ctx.scratch.lastSlotsRanges = freeRanges(slots);
              return {
                ok: true,
                service: { id: service.id, name: service.name, price: service.priceMinor || null, duration: service.duration },
                professional: { id: professional.id, name: professional.name },
                firstAvailableDate: dateStr,
                dateLabel: format(d, "EEEE d 'de' MMMM", { locale: es }),
                slots: slots.slice(0, 9),
                daysSearched: offset + 1,
              };
            }
          }
          return { ok: true, noneFound: true, daysSearched: 7 };
        } catch (err: any) {
          return { ok: false, error: 'find_next_failed', details: err?.message };
        }
      },
    }),

    /**
     * Create the appointment in the DB. Use ONLY after the client has confirmed.
     */
    create_appointment: tool({
      description:
        'Crea la cita en el sistema. ⚠️ SOLO úsalo cuando hayas recibido un mensaje "[ACCIÓN DEL CLIENTE] Tocó ✅ Confirmar" O cuando el cliente escribió textualmente "sí"/"dale"/"confirmo"/"perfecto" DESPUÉS de haber visto el resumen de present_confirmation. NUNCA antes.',
      inputSchema: z.object({
        serviceId: z.string(),
        dateTime: z.string().describe('Fecha y hora en ISO 8601 LOCAL del shop: yyyy-MM-ddTHH:mm:ss (sin Z ni offset).'),
        professionalId: z.string().optional(),
        clientName: z.string().describe('Nombre de quien va a la cita. Si no lo sabes, pregúntalo ANTES de llamar esta tool.'),
        forSomeoneElse: z.boolean().optional().describe('true si la cita es para otra persona (su madre, un hijo). clientName es el nombre de esa persona.'),
      }),
      execute: async ({ serviceId, dateTime, professionalId: requestedPro, clientName, forSomeoneElse }) => {
        try {
          if (KINSHIP.test(clientName ?? '')) {
            return { ok: false, error: 'client_name_required', message: 'Eso no es un nombre. Pregunta cómo se llama la persona que va a la cita.' };
          }
          if (!clientName || clientName.trim().toLowerCase() === 'cliente' || clientName.trim().length < 2) {
            return { ok: false, error: 'client_name_required', message: 'Pregúntale al cliente su nombre antes de crear la cita.' };
          }

          if (!ctx.scratch.serviceConfirmedByClient || ctx.scratch.serviceId !== serviceId) {
            return {
              ok: false,
              error: 'service_not_confirmed_by_client',
              message: 'El cliente NO confirmó este servicio. NO crees la cita.',
            };
          }

          if (ctx.guidedDemo) {
            const missing = await missingForPhone(db, ctx.phoneNumber);
            if (missing.length) {
              return {
                ok: false,
                error: 'clinic_details_required',
                missing,
                message: 'La demo NO está reservada. Pide en un solo mensaje los datos que faltan, guárdalos con save_clinic_details y vuelve a llamar a create_appointment con los mismos datos.',
              };
            }
          }

          const service = await db.service.findFirst({
            where: { id: serviceId, shopId: ctx.shopId, isActive: true },
          });
          if (!service) return { ok: false, error: 'service_not_found' };

          // Si le daba igual, es quien salía en el resumen que confirmó.
          const professionalId = requestedPro === ANY_PROFESSIONAL ? ctx.scratch.confirmShown?.split('|')[1] : requestedPro;
          const professionalRes = await resolveProfessional(ctx.shopId, professionalId, ctx.scratch.professionalId);
          if (!professionalRes.ok) return professionalRes;

          const start = parseShopLocal(dateTime, ctx.shopTimezone);
          if (Number.isNaN(start.getTime())) return { ok: false, error: 'invalid_datetime' };
          if (isBefore(start, new Date())) {
            return { ok: false, error: 'datetime_in_past', message: 'Esa hora ya pasó. Ofrece otro slot.' };
          }
          const end = addMinutes(start, service.duration);

          // Solo se reserva lo que el paciente vio en el resumen, y después de verlo: el
          // modelo no puede cambiar el día o la hora entre el resumen y la cita.
          if (
            ctx.pendingInteractive ||
            ctx.scratch.confirmShown !== confirmationKey(service.id, professionalRes.professional.id, start)
          ) {
            return {
              ok: false,
              error: 'not_confirmed_by_client',
              message:
                'El cliente no ha visto ni confirmado un resumen con este servicio, profesional, día y hora. Llama a present_confirmation con esos datos y espera su respuesta.',
            };
          }

          // Conflict guard
          const conflict = await db.appointment.findFirst({
            where: {
              shopId: ctx.shopId,
              professionalId: professionalRes.professional.id,
              status: { in: ['SCHEDULED', 'CONFIRMED'] },
              startTime: { lt: end },
              endTime: { gt: start },
            },
            select: { id: true, startTime: true },
          });
          if (conflict) return { ok: false, error: 'slot_taken' };

          // Cola de adelanto: si la cita queda a más de 24 h, el agente pregunta UNA vez
          // si el paciente quiere que le avisen cuando se libere un hueco antes.
          const askAdvance = start.getTime() - Date.now() > 24 * 60 * 60 * 1000;
          const done = {
            ok: true,
            dateLabel: patientDateLabel(start, ctx),
            service: service.name,
            professional: professionalRes.professional.name,
            ...(askAdvance
              ? {
                  nextStep:
                    'Tras confirmar la cita, pregunta UNA sola vez y en una frase corta si quiere que le avises por WhatsApp si se libera un horario antes para adelantarla. Si dice que sí, llama a set_advance_preference con optIn=true. Si dice que no o no contesta a eso, no insistas.',
                }
              : {}),
          };

          if (ctx.proposed) {
            propose(ctx.proposed, {
              type: 'create',
              serviceId: service.id,
              professionalId: professionalRes.professional.id,
              startTime: start.toISOString(),
              clientName,
              ...(forSomeoneElse ? { forSomeoneElse } : {}),
              label: `Crear cita: ${service.name}, ${done.dateLabel}, con ${done.professional}, a nombre de ${clientName}`,
            });
            const old = ctx.scratch.movingAppointmentId && await movableAppointment(ctx, ctx.scratch.movingAppointmentId);
            if (old) {
              propose(ctx.proposed, {
                type: 'cancel', appointmentId: old.id, label: `Cancelar cita: ${patientDateLabel(old.startTime, ctx)}`,
              });
            }
            return done;
          }

          // Reserva a través del servicio único (T10). El servicio recalcula el fin con
          // la duración del catálogo y devuelve SLOT_TAKEN si la restricción de exclusión
          // detecta que el hueco se ocupó entre la guarda de arriba y el insert.
          const booking = await createBooking(db, { shopId: ctx.shopId }, {
            professionalId: professionalRes.professional.id,
            serviceId: service.id,
            clientName,
            clientPhone: ctx.phoneNumber,
            startTime: start,
            source: 'whatsapp',
            keepClientName: forSomeoneElse,
          });

          if (!booking.ok) {
            return {
              ok: false,
              error: booking.code === 'SLOT_TAKEN' ? 'slot_taken' : 'create_failed',
            };
          }

          const appt = { id: booking.appointmentId };

          const client = await db.client.findFirstOrThrow({
            where: { shopId: ctx.shopId, phoneNumber: ctx.phoneNumber },
            select: { id: true },
          });

          await db.client.update({
            where: { id: client.id },
            data: { visitCount: { increment: 1 } },
          });

          // Era un cambio: la cita anterior se cancela ahora que la nueva ya existe. Si esto
          // falla, el paciente tiene dos citas, no ninguna, y se lo decimos.
          const moving = ctx.scratch.movingAppointmentId;
          let moved = {};
          if (moving) {
            const cancelled = await cancelPatientAppointment(db, { shopId: ctx.shopId, phone: ctx.phoneNumber }, moving)
              .catch(() => false);
            moved = cancelled
              ? { previousAppointment: 'Cancelada automáticamente. No llames a cancel_appointment. Dile que su cita quedó cambiada.' }
              : { previousAppointment: 'NO se pudo cancelar la anterior. Díselo y llama a escalate_to_human.' };
          }

          // Clear scratch — appointment lifecycle is done
          clearBookingScratch(ctx.scratch);

          return { ...done, ...moved, appointmentId: appt.id };
        } catch (err: any) {
          // DEF-001. La guarda de conflicto de arriba deja una ventana de carrera; la
          // restricción de exclusión en BD la cierra. Cuando dispara, el resultado de
          // negocio es el mismo que el de la guarda previa: el hueco ya está ocupado.
          // Devolver 'slot_taken' permite al agente ofrecer otro horario en lugar de
          // responder con un fallo genérico al paciente.
          if (isSlotOverlapError(err)) {
            return { ok: false, error: 'slot_taken' };
          }
          return { ok: false, error: 'create_failed', details: err?.message };
        }
      },
    }),

    /**
     * Get all upcoming appointments for the current client.
     */
    get_client_appointments: tool({
      description:
        'Devuelve las citas FUTURAS del cliente que escribió. Úsalo cuando el cliente pregunte por sus citas o quiera cancelar/reagendar sin haber especificado cuál.',
      inputSchema: z.object({}),
      execute: async () => {
        const upcoming = await db.appointment.findMany({
          where: {
            shopId: ctx.shopId,
            clientWhatsApp: ctx.phoneNumber,
            startTime: { gte: new Date() },
            status: { in: ['SCHEDULED', 'CONFIRMED'] },
          },
          orderBy: { startTime: 'asc' },
          take: 5,
          include: { service: true, professional: true },
        });
        return {
          ok: true,
          appointments: upcoming.map(a => ({
            id: a.id,
            dateTime: a.startTime.toISOString(),
            dateLabel: patientDateLabel(a.startTime, ctx),
            service: a.service?.name,
            professional: a.professional?.name,
            status: a.status,
          })),
        };
      },
    }),

    cancel_appointment: tool({
      description: 'Cancela una cita por ID. Sólo úsalo tras confirmar con el cliente.',
      inputSchema: z.object({
        appointmentId: z.string(),
      }),
      execute: async ({ appointmentId }) => {
        try {
          const appt = await db.appointment.findFirst({
            where: { id: appointmentId, shopId: ctx.shopId, clientWhatsApp: ctx.phoneNumber },
          });
          if (!appt) return { ok: false, error: 'appointment_not_found_or_not_yours' };
          if (appt.status === 'CANCELLED') return { ok: true, alreadyCancelled: true };
          if (ctx.proposed) {
            propose(ctx.proposed, {
              type: 'cancel',
              appointmentId: appt.id,
              label: `Cancelar cita: ${patientDateLabel(appt.startTime, ctx)}`,
            });
          } else {
            await cancelPatientAppointment(db, { shopId: ctx.shopId, phone: ctx.phoneNumber }, appt.id);
          }
          return {
            ok: true,
            dateLabel: patientDateLabel(appt.startTime, ctx),
          };
        } catch (err: any) {
          return { ok: false, error: 'cancel_failed', details: err?.message };
        }
      },
    }),

    set_advance_preference: tool({
      description:
        'Activa o desactiva el aviso de adelanto de una cita del cliente: si se libera un horario antes, IAEVA le escribe para proponerle adelantarla. Úsalo SOLO cuando el cliente lo pida o acepte explícitamente.',
      inputSchema: z.object({
        appointmentId: z.string(),
        optIn: z.boolean(),
      }),
      execute: async ({ appointmentId, optIn }) => {
        try {
          const appt = await db.appointment.findFirst({
            where: { id: appointmentId, shopId: ctx.shopId, clientWhatsApp: ctx.phoneNumber },
            select: { id: true, startTime: true },
          });
          if (!appt) return { ok: false, error: 'appointment_not_found_or_not_yours' };
          if (ctx.proposed) {
            const dateLabel = patientDateLabel(appt.startTime, ctx);
            propose(ctx.proposed, {
              type: 'advance',
              appointmentId: appt.id,
              optIn,
              label: `${optIn ? 'Avisar' : 'Dejar de avisar'} si se libera un horario antes de la cita: ${dateLabel}`,
            });
            return { ok: true, optIn, dateLabel };
          }
          const updated = await setAdvanceOptIn(db as never, ctx.shopId, appt.id, optIn);
          if (!updated) return { ok: false, error: 'appointment_not_active' };
          return { ok: true, optIn, dateLabel: patientDateLabel(appt.startTime, ctx) };
        } catch (err: any) {
          return { ok: false, error: 'preference_failed', details: err?.message };
        }
      },
    }),

    /**
     * Prepare to reschedule an appointment. Does NOT cancel yet — only loads
     * the service into scratch so the next slot search inherits it. The original
     * appointment is only cancelled once the new one is successfully created.
     */
    reschedule_appointment: tool({
      description:
        'Prepara el reagendado: carga el servicio del appointment en scratch para que `find_available_slots` lo herede. NO cancela la cita original — eso pasa automáticamente al crear la nueva. Tras llamar esta tool, usa `find_available_slots` con el nuevo día que pida el cliente.',
      inputSchema: z.object({
        appointmentId: z.string(),
      }),
      execute: async ({ appointmentId }) => {
        try {
          const appt = await db.appointment.findFirst({
            where: { id: appointmentId, shopId: ctx.shopId, clientWhatsApp: ctx.phoneNumber },
            include: { service: true, professional: true },
          });
          if (!appt) return { ok: false, error: 'appointment_not_found_or_not_yours' };
          if (!(await movableAppointment(ctx, appt.id))) return { ok: false, error: 'appointment_not_active' };
          ctx.scratch.movingAppointmentId = appt.id;
          // Es el servicio de su propia cita: no hay que volver a preguntárselo.
          ctx.scratch.serviceConfirmedByClient = true;
          ctx.scratch.serviceId = appt.service?.id;
          ctx.scratch.serviceName = appt.service?.name;
          ctx.scratch.servicePriceMinor = appt.service?.priceMinor;
          ctx.scratch.serviceDuration = appt.service?.duration;
          ctx.scratch.professionalId = appt.professional?.id;
          ctx.scratch.professionalName = appt.professional?.name ?? undefined;
          return {
            ok: true,
            oldAppointmentId: appt.id,
            oldDateLabel: patientDateLabel(appt.startTime, ctx),
            service: { id: appt.service?.id, name: appt.service?.name },
            professional: { id: appt.professional?.id, name: appt.professional?.name },
            note: 'La cita original sigue en pie. Sigue con find_available_slots (NO vuelvas a preguntar el servicio ni el profesional), present_confirmation y create_appointment: al crear la nueva, la anterior se cancela sola. NO llames a cancel_appointment.',
          };
        } catch (err: any) {
          return { ok: false, error: 'reschedule_failed', details: err?.message };
        }
      },
    }),

    /**
     * Resolve a service the client mentioned by name (text). Use this when the
     * client writes the service literally — "quiero una limpieza dental", "consulta",
     * "barba y corte". Returns the matched service AND sets the confirmation
     * flag in scratch so downstream tools accept it.
     *
     * If NO clear match: returns suggestions so the LLM can clarify.
     */
    lookup_service_by_name: tool({
      description:
        'Busca un servicio por el nombre que escribió el cliente (no tocó ningún picker). Úsalo cuando el cliente dijo el nombre en texto. Confirma el servicio en scratch si hay match exacto. Si NO hay match claro, devuelve sugerencias y debes mostrar el picker.',
      inputSchema: z.object({
        clientText: z
          .string()
          .describe('Texto literal del cliente con el nombre del servicio (ej. "quiero una limpieza", "consulta general").'),
      }),
      execute: async ({ clientText }) => {
        const services = await db.service.findMany({
          where: { shopId: ctx.shopId, isActive: true },
          select: { id: true, name: true, priceMinor: true, duration: true },
        });
        if (services.length === 0) return { ok: false, error: 'no_services' };

        const lower = clientText.toLowerCase().trim();
        // Score each service by name match
        const scored = services.map(s => {
          const name = s.name.toLowerCase();
          let score = 0;
          if (lower === name) score = 100;
          else if (lower.includes(name)) score = 80;
          else if (name.includes(lower)) score = 60;
          else {
            // Token overlap
            const lowerTokens = new Set(lower.split(/\s+/).filter(t => t.length > 2));
            const nameTokens = name.split(/\s+/).filter(t => t.length > 2);
            const matches = nameTokens.filter(t => lowerTokens.has(t)).length;
            if (matches > 0) score = 40 + matches * 10;
            // «blanquearme» y «blanqueamiento» son lo mismo para quien escribe.
            else if (plainWords(name).some((n) => n.length >= 7 && plainWords(lower).some((w) => w.length >= 7 && w.slice(0, 6) === n.slice(0, 6)))) score = 65;
          }
          return { service: s, score };
        }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);

        if (scored.length === 0) {
          return {
            ok: false,
            error: 'no_match',
            message: 'Ningún servicio coincide. Llama a present_service_picker.',
            availableServices: services.map(s => ({ id: s.id, name: s.name })),
          };
        }

        const top = scored[0];
        const isAmbiguous = scored.length > 1 && top.score - scored[1].score < 20;

        if (top.score < 60 || isAmbiguous) {
          ctx.candidateServiceIds = scored.map((x) => x.service.id);
          return {
            ok: false,
            error: 'ambiguous_match',
            message: 'Match no es claro. Llama a present_service_picker para que el cliente elija.',
            candidates: scored.slice(0, 3).map(x => ({ id: x.service.id, name: x.service.name, score: x.score })),
          };
        }

        // Confirmed match — set flag in scratch
        // Otro servicio no es un cambio de aquella cita: la anterior se queda como está.
        if (ctx.scratch.serviceId !== top.service.id) ctx.scratch.movingAppointmentId = undefined;
        ctx.scratch.serviceId = top.service.id;
        ctx.scratch.serviceName = top.service.name;
        ctx.scratch.servicePriceMinor = top.service.priceMinor;
        ctx.scratch.serviceDuration = top.service.duration;
        ctx.scratch.serviceConfirmedByClient = true;
        ctx.serviceJustNamed = true;

        return {
          ok: true,
          confirmed: true,
          service: {
            id: top.service.id,
            name: top.service.name,
            price: top.service.priceMinor || null,
            duration: top.service.duration,
          },
        };
      },
    }),

    // ──────────────────────────────────────────────────────────────────
    // UI tools
    // ──────────────────────────────────────────────────────────────────

    present_service_picker: tool({
      description:
        'Muestra al cliente la lista interactiva de servicios para que toque uno. ⚠️ DEBES usar esto cuando el cliente quiera agendar/ver horarios y no haya dicho explícitamente qué servicio quiere. NO asumas un servicio por defecto.',
      inputSchema: z.object({
        bodyText: z
          .string()
          .max(800)
          .describe('Texto introductorio en tu voz. Máximo 2 oraciones, sin listar los servicios (la lista la pone WhatsApp).'),
        relevantServiceIds: z.array(z.string()).optional().describe('Ids de los servicios que encajan con lo que pide, para que salgan los primeros. Solo caben 10.'),
      }),
      execute: async ({ bodyText, relevantServiceIds }) => {
        if (ctx.pendingInteractive) {
          return { ok: false, error: 'already_presented_this_turn' };
        }
if (ctx.serviceJustNamed) {
          return { ok: false, error: 'service_already_known', message: 'Ya sabes el servicio. Sigue con lo que falte: el día o el profesional.' };
        }
                const services = await db.service.findMany({
          where: { shopId: ctx.shopId, isActive: true },
          orderBy: { priceMinor: 'asc' },
        });
        if (services.length === 0) return { ok: false, error: 'no_services' };
        const first = [...(relevantServiceIds ?? []), ...(ctx.candidateServiceIds ?? [])];
        const rank = (id: string) => (first.includes(id) ? first.indexOf(id) : first.length);
        const rows = [...services].sort((a, b) => rank(a.id) - rank(b.id)).slice(0, 10).map(s => {
          const title = rowTitle(s.name);
          const detail = `${s.priceMinor > 0 ? `${formatMinorUnits(s.priceMinor, ctx.shopCurrency)} · ` : ''}${s.duration}min`;
          return {
            id: `service:${s.id}`,
            title,
            description: (title === s.name ? detail : `${detail} · ${s.name}`).slice(0, 72),
          };
        });
        // WhatsApp admite diez filas: lo que no cabe hay que decirlo, o parece que no existe.
        const more = services.length > rows.length ? '\n\nHay más servicios que no caben en la lista: basta con escribir el nombre.' : '';
        ctx.pendingInteractive = {
          kind: 'list',
          bodyText: unwrapBodyText(bodyText) + more,
          buttonLabel: 'Ver servicios',
          sections: [{ title: 'Servicios', rows }],
        };
        return { ok: true, presented: rows.length };
      },
    }),

    present_professional_picker: tool({
      description:
        'Muestra al cliente la lista de profesionales disponibles para que toque uno. Úsalo cuando hay varios profesionales y el cliente no ha dicho con quién prefiere atenderse. NO la uses si dijo que le da igual: pasa professionalId="any" a find_available_slots.',
      inputSchema: z.object({
        bodyText: z.string().max(800),
      }),
      execute: async ({ bodyText }) => {
        if (ctx.pendingInteractive) {
          return { ok: false, error: 'already_presented_this_turn' };
        }
        if (ctx.scratch.professionalId === ANY_PROFESSIONAL) {
          return { ok: false, error: 'any_professional_is_fine', message: 'Ya dijo que le da igual con quién. No se lo preguntes: sigue con professionalId="any".' };
        }
        const professionals = await db.professional.findMany({
          where: { shopId: ctx.shopId },
          select: { id: true, name: true },
        });
        if (professionals.length === 0) return { ok: false, error: 'no_professionals' };
        const rows = [
          ...(professionals.length > 1
            ? [{ id: `professional:${ANY_PROFESSIONAL}`, title: 'Me da igual', description: 'Con quien esté disponible' }]
            : []),
          ...professionals.slice(0, 9).map(s => ({
            id: `professional:${s.id}`,
            title: rowTitle(s.name ?? 'Profesional'),
          })),
        ];
        ctx.pendingInteractive = {
          kind: 'list',
          bodyText: unwrapBodyText(bodyText),
          buttonLabel: 'Ver profesionales',
          sections: [{ title: 'Profesionales', rows }],
        };
        return { ok: true, presented: professionals.length };
      },
    }),

    present_slot_picker: tool({
      description:
        'Muestra al cliente los horarios disponibles como lista interactiva con secciones Mañana/Tarde. Úsalo después de find_available_slots cuando quieras que el cliente elija con un toque.',
      inputSchema: z.object({
        bodyText: z.string().max(800).describe('Texto introductorio. Ejemplo: "Estos son los horarios del lunes 12:"'),
      }),
      execute: async ({ bodyText }) => {
        if (ctx.pendingInteractive) {
          return { ok: false, error: 'already_presented_this_turn' };
        }
        const slots = ctx.scratch.lastSlotsOffered ?? [];
        if (slots.length === 0) return { ok: false, error: 'no_slots_loaded' };
        const morning = slots.filter(s => parseInt(s.split(':')[0], 10) < 12);
        const afternoon = slots.filter(s => parseInt(s.split(':')[0], 10) >= 12);
        const sections: Array<{
          title: string;
          rows: Array<{ id: string; title: string; description?: string }>;
        }> = [];
        if (morning.length) sections.push({ title: 'Mañana', rows: morning.map(s => ({ id: `slot:${s}`, title: to12h(s) })) });
        if (afternoon.length) sections.push({ title: 'Tarde', rows: afternoon.map(s => ({ id: `slot:${s}`, title: to12h(s) })) });
        ctx.pendingInteractive = {
          kind: 'list',
          bodyText: unwrapBodyText(bodyText),
          buttonLabel: 'Ver horarios',
          sections,
        };
        return { ok: true, presented: slots.length };
      },
    }),

    present_confirmation: tool({
      description:
        '⚠️ ÚLTIMO PASO antes de crear la cita: enseña al cliente el resumen con botones para confirmar/cambiar/cancelar. El resumen (servicio, profesional, día, hora y precio) lo escribe el sistema con los datos que pasas aquí. Úsalo SOLO cuando tengas servicio + fecha + hora. NO crees la cita sin pasar por aquí.',
      inputSchema: z.object({
        dateTime: z.string().describe('Fecha y hora en ISO 8601 LOCAL del shop: yyyy-MM-ddTHH:mm:ss (sin Z ni offset).'),
        professionalId: z.string().optional(),
        bodyText: z.string().max(200).optional().describe(
          'Frase corta de apertura, en el trato del cliente. Ej: "Queda así para confirmar:". SIN servicio, fecha, hora ni precio: eso lo añade el sistema.',
        ),
        additional: z.boolean().optional().describe(
          'true SOLO si el cliente ya tiene una cita de este servicio y dijo que quiere otra más (no un cambio).',
        ),
      }),
      execute: async ({ dateTime, professionalId, bodyText, additional }) => {
        if (ctx.pendingInteractive) {
          return { ok: false, error: 'already_presented_this_turn' };
        }
        // Hard guard: service must have been confirmed by the client. Prevents
        // the LLM from rushing to confirmation with an invented service.
        if (!ctx.scratch.serviceConfirmedByClient || !ctx.scratch.serviceId) {
          return {
            ok: false,
            error: 'service_not_confirmed_by_client',
            message: 'No puedes mostrar confirmación sin que el cliente haya elegido un servicio. Usa present_service_picker primero.',
          };
        }
        const service = await db.service.findFirst({
          where: { id: ctx.scratch.serviceId, shopId: ctx.shopId, isActive: true },
          select: { id: true, name: true, priceMinor: true },
        });
        if (!service) return { ok: false, error: 'service_not_found' };
        const who = await eligibleProfessionals(ctx, professionalId);
        if (!who.ok) return who;

        const start = parseShopLocal(dateTime, ctx.shopTimezone);
        if (Number.isNaN(start.getTime())) return { ok: false, error: 'invalid_datetime' };
        if (isBefore(start, new Date())) {
          return { ok: false, error: 'datetime_in_past', message: 'Esa hora ya pasó. Ofrece otro horario.' };
        }
        const date = formatYMD(start, ctx.shopTimezone);
        const time = formatHHmm(start, ctx.shopTimezone);
        const free = await Promise.all(who.list.map((p) => getOptimizedSlots(ctx.shopId, p.id, date, service.id)));
        const professional = who.list.find((_, i) => free[i].includes(time));
        if (!professional) {
          return {
            ok: false,
            error: 'slot_not_available',
            message: 'Ese horario no está libre. Llama a find_available_slots con preferredTime y ofrécele los más cercanos.',
          };
        }

        const moving = ctx.scratch.movingAppointmentId
          ? await movableAppointment(ctx, ctx.scratch.movingAppointmentId)
          : null;
        if (!moving && !additional) {
          const same = await db.appointment.findFirst({
            where: {
              shopId: ctx.shopId, clientWhatsApp: ctx.phoneNumber, serviceId: service.id,
              status: { in: ['SCHEDULED', 'CONFIRMED'] }, startTime: { gt: new Date() },
            },
            orderBy: { startTime: 'asc' },
            select: { id: true, startTime: true },
          });
          if (same) {
            return {
              ok: false,
              error: 'already_has_this_service',
              message:
                `Ya tiene una cita de ${service.name} el ${patientDateLabel(same.startTime, ctx)} (id=${same.id}). ` +
                'Si quiere cambiarla, llama a reschedule_appointment con ese id y sigue. Si quiere otra más, repite esta llamada con additional=true. Si no está claro, pregúntaselo.',
            };
          }
        }

        // La fecha, la hora y el precio no los redacta el modelo: así lo que el paciente
        // confirma es exactamente lo que se guarda.
        const intro = unwrapBodyText(bodyText ?? '');
        ctx.scratch.professionalId = professional.id;
        ctx.scratch.professionalName = professional.name || undefined;
        ctx.scratch.confirmShown = confirmationKey(service.id, professional.id, start);
        ctx.pendingInteractive = {
          kind: 'buttons',
          bodyText: [
            intro && !/\d/.test(intro) ? `${intro}\n` : null,
            `*${service.name}*${professional.name ? ` con ${professional.name}` : ''}`,
            `📅 ${patientDateLabel(start, ctx)}`,
            service.priceMinor > 0 ? `💵 ${formatMinorUnits(service.priceMinor, ctx.shopCurrency)}` : null,
            moving ? `🔁 En lugar de la cita del ${patientDateLabel(moving.startTime, ctx)}` : null,
            '\n¿La confirmamos?',
          ].filter(Boolean).join('\n'),
          buttons: [
            { id: 'confirm:yes', title: '✅ Confirmar' },
            { id: 'confirm:change', title: '✏️ Cambiar hora' },
            { id: 'confirm:no', title: '❌ Cancelar' },
          ],
        };
        return { ok: true };
      },
    }),

    send_location: tool({
      description:
        'Envía la ubicación del negocio como pin de mapa nativo de WhatsApp. Úsalo cuando el cliente pregunte por la dirección, cómo llegar, ubicación o pida el mapa.',
      inputSchema: z.object({}),
      execute: async () => {
        if (ctx.pendingInteractive) {
          return { ok: false, error: 'already_presented_this_turn' };
        }
        const shop = await db.shop.findUnique({
          where: { id: ctx.shopId },
          select: { name: true, address: true, latitude: true, longitude: true },
        });
        if (!shop?.latitude || !shop?.longitude) {
          return {
            ok: false,
            error: 'no_coordinates',
            addressFallback: shop?.address ?? null,
          };
        }
        ctx.pendingInteractive = {
          kind: 'location',
          latitude: shop.latitude,
          longitude: shop.longitude,
          name: shop.name ?? undefined,
          address: shop.address ?? undefined,
        };
        return { ok: true, sentTo: shop.address };
      },
    }),

    escalate_to_human: tool({
      description:
        'Marca esta conversación como "tomada por humano". Úsalo cuando el cliente esté muy enojado, tenga una queja grave, o pida hablar con una persona. NO la uses para horarios, días cerrados, precios ni para agendar: eso lo resuelves tú.',
      inputSchema: z.object({
        reason: z.enum(['sentiment', 'client_request', 'complex_query']),
      }),
      execute: async ({ reason }) => {
        await markHumanTakeover(ctx.shopId, ctx.phoneNumber, reason);
        ctx.escalated = true;
        ctx.teamNotified = true;
        ctx.pendingInteractive = null;
        return {
          ok: true,
          message: 'Desde ahora contesta una persona y tú ya no recibirás sus mensajes. Si describe un problema de salud que puede ser urgente, dile primero que acuda a urgencias. Despídete diciendo que le responden por aquí. NO le hagas preguntas ni le ofrezcas opciones.',
        };
      },
    }),

    // El tipo la da por presente; solo existe en el WhatsApp de IAEVA.
    ...((ctx.guidedDemo ? { save_clinic_details: saveClinicDetailsTool(ctx) } : {}) as { save_clinic_details: ReturnType<typeof saveClinicDetailsTool> }),
  };

  // Wrap every tool's execute() with observability logging. This way each
  // call is timed and persisted to ToolCall without touching individual tools.
  const wrapped: any = {};
  for (const [name, def] of Object.entries(baseTools)) {
    const t = def as any;
    const original = t.execute;
    const tracked = async (input: any) => {
      if (ctx.escalated && name.startsWith('present_')) {
        return { ok: false, error: 'already_escalated', message: 'Ya pasaste la conversación a una persona: no ofrezcas opciones.' };
      }
      const started = Date.now();
      try {
        const output = await original(input);
        logToolCall({
          toolName: name,
          shopId: ctx.shopId,
          phoneNumber: ctx.phoneNumber,
          durationMs: Date.now() - started,
          input,
          output,
        });
        return output;
      } catch (err: any) {
        logToolCall({
          toolName: name,
          shopId: ctx.shopId,
          phoneNumber: ctx.phoneNumber,
          durationMs: Date.now() - started,
          input,
          output: { ok: false, error: 'thrown_exception', message: err?.message },
        });
        throw err;
      }
    };
    wrapped[name] = { ...t, execute: tracked };
  }
  return wrapped as typeof baseTools;
}

export type AgentTools = ReturnType<typeof buildTools>;
