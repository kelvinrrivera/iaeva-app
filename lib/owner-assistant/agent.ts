/**
 * Asistente del dueño: la clínica gestiona su agenda escribiendo a IAEVA por WhatsApp.
 *
 *   «¿Qué tengo mañana?» · «Bloquéame el jueves por la tarde» · «Mueve a Ana al viernes a
 *   las 10» · «¿Cómo vamos este mes?»
 *
 * Solo responde al número del dueño (`ownerNotificationPhone`) y solo si la clínica lo
 * activó. Lo que toca a pacientes —cancelar, mover, bloquear— se hace en dos pasos: el
 * asistente enseña lo que va a hacer y lo ejecuta cuando el dueño dice que sí. Esa
 * confirmación la exige el servidor, no el modelo: la acción pendiente se guarda en la
 * conversación y solo se ejecuta si coincide con la que se enseñó.
 */

import { pushAppointmentToCalendar } from '@/lib/integrations/google-calendar';
import { generateText, stepCountIs, tool, type ModelMessage } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';
import { createHash } from 'crypto';
import type { PrismaClient } from '@prisma/client';
import { DEFAULT_MODEL } from '@/lib/gemini';
import { zonedDate, zonedTimeToInstant, weekdayOf } from '@/lib/time/zoned';
import { fmtDay, fmtTime, replyToPatient, type ShopClock } from '@/lib/gapfill/messages';
import { fitsAt, releaseSlot } from '@/lib/gapfill/engine';
import { pmsSlotFree, pushAppointmentChange } from '@/lib/pms/push';
import { loadRisks } from '@/lib/noshow/risk';
import { computeValueReport } from '@/lib/reports/value';
import { getOptimizedSlots } from '@/lib/whatsapp/slot-optimizer';
import { sendTemplateByPurpose } from '@/lib/whatsapp/sender';
import { formatMinorUnits } from '@/lib/localization/money';

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const PENDING_TTL_MS = 15 * 60_000;

const digits = (p: string | null | undefined) => (p ?? '').replace(/\D/g, '');

/** ¿El mensaje viene del dueño? Compara solo cifras: el dueño se guarda como +1809…, Meta envía 1809… */
export function isOwnerPhone(ownerPhone: string | null | undefined, from: string): boolean {
  const a = digits(ownerPhone);
  const b = digits(from);
  return a.length >= 8 && a === b;
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Huella estable de una acción, para comprobar que lo confirmado es lo que se enseñó. */
export function actionHash(name: string, args: Record<string, unknown>): string {
  const clean = Object.fromEntries(Object.entries(args).filter(([k]) => k !== 'confirmado').sort(([a], [b]) => a.localeCompare(b)));
  return createHash('sha256').update(`${name}:${JSON.stringify(clean)}`).digest('hex').slice(0, 24);
}

interface Pending { hash: string; at: number }

type Db = PrismaClient;

export async function runOwnerAssistant(
  db: Db,
  args: { shopId: string; phone: string; message: string; conversationId: string | null },
  now = new Date(),
): Promise<void> {
  const shop = await db.shop.findUnique({
    where: { id: args.shopId },
    select: { id: true, name: true, timezone: true, country: true, currency: true, professionals: { select: { id: true, name: true } } },
  });
  if (!shop) return;
  const tz = shop.timezone ?? 'America/Santo_Domingo';
  const clock: ShopClock = { timeZone: tz, country: shop.country ?? 'DO' };
  const today = zonedDate(now, tz);
  const at = (date: string, hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return zonedTimeToInstant(date, h * 60 + (m || 0), tz);
  };
  const label = (d: Date) => `${fmtDay(d, clock)} a las ${fmtTime(d, clock)}`;

  // Acción pendiente de confirmar, guardada en la conversación.
  const convo = args.conversationId
    ? await db.whatsAppConversation.findUnique({ where: { id: args.conversationId }, select: { stateJson: true } })
    : null;
  let state: Record<string, unknown> = {};
  try { state = JSON.parse(convo?.stateJson || '{}'); } catch { state = {}; }
  const pending = state.ownerPending as Pending | undefined;
  const saveState = async (patch: Record<string, unknown>) => {
    if (!args.conversationId) return;
    state = { ...state, ...patch };
    await db.whatsAppConversation.update({ where: { id: args.conversationId }, data: { stateJson: JSON.stringify(state) } });
  };

  /** Dos pasos: sin confirmar se guarda y se enseña; confirmado solo pasa si coincide. */
  async function gate(name: string, input: Record<string, unknown>, preview: string): Promise<{ proceed: boolean; result?: unknown }> {
    const hash = actionHash(name, input);
    if (input.confirmado === true && pending && pending.hash === hash && now.getTime() - pending.at < PENDING_TTL_MS) {
      await saveState({ ownerPending: null });
      return { proceed: true };
    }
    await saveState({ ownerPending: { hash, at: now.getTime() } satisfies Pending });
    return { proceed: false, result: { needsConfirmation: true, preview, instruction: 'Enseña el resumen al dueño y pregunta si lo confirmas. Cuando diga que sí, repite esta herramienta con los MISMOS datos y confirmado=true.' } };
  }

  const findPro = (name?: string) => {
    if (!name) return null;
    const n = norm(name);
    return shop.professionals.find((p) => norm(p.name).includes(n) || n.includes(norm(p.name))) ?? null;
  };

  const tools = {
    agenda: tool({
      description: 'Citas de un día (por defecto hoy), con su riesgo de ausencia. Devuelve ids para otras acciones.',
      inputSchema: z.object({ fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD en la zona de la clínica') }),
      execute: async ({ fecha }) => {
        const date = fecha ?? today;
        const appts = await db.appointment.findMany({
          where: { shopId: shop.id, startTime: { gte: at(date, '00:00'), lt: zonedTimeToInstant(date, 24 * 60, tz) }, status: { not: 'CANCELLED' } },
          orderBy: { startTime: 'asc' },
          select: {
            id: true, clientId: true, clientName: true, clientWhatsApp: true, startTime: true, createdAt: true, source: true,
            patientConfirmedAt: true, status: true, service: { select: { name: true } }, professional: { select: { name: true } },
          },
        });
        const risks = await loadRisks(db as never, shop.id, appts.filter((a) => a.startTime > now), now).catch(() => new Map());
        return {
          fecha: fmtDay(at(date, '12:00'), clock),
          citas: appts.map((a) => ({
            id: a.id, hora: fmtTime(a.startTime, clock), paciente: a.clientName, servicio: a.service?.name,
            profesional: a.professional?.name, estado: a.status, confirmada: !!a.patientConfirmedAt,
            riesgo: risks.get(a.id)?.level ?? null,
          })),
        };
      },
    }),

    buscar_paciente: tool({
      description: 'Próximas citas de un paciente por nombre.',
      inputSchema: z.object({ nombre: z.string().min(2) }),
      execute: async ({ nombre }) => {
        const appts = await db.appointment.findMany({
          where: { shopId: shop.id, startTime: { gt: now }, status: { in: ['SCHEDULED', 'CONFIRMED'] }, clientName: { contains: nombre, mode: 'insensitive' } },
          orderBy: { startTime: 'asc' },
          take: 8,
          select: { id: true, clientName: true, startTime: true, service: { select: { name: true } }, professional: { select: { name: true } } },
        });
        return appts.map((a) => ({ id: a.id, paciente: a.clientName, cuando: label(a.startTime), servicio: a.service?.name, profesional: a.professional?.name }));
      },
    }),

    horarios_libres: tool({
      description: 'Horas libres de un día para un servicio, por profesional.',
      inputSchema: z.object({ fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), servicio: z.string().optional(), profesional: z.string().optional() }),
      execute: async ({ fecha, servicio, profesional }) => {
        const services = await db.service.findMany({ where: { shopId: shop.id, isActive: true }, select: { id: true, name: true } });
        const svc = (servicio && services.find((s) => norm(s.name).includes(norm(servicio)))) || services[0];
        if (!svc) return { error: 'No hay servicios activos.' };
        const pros = profesional ? [findPro(profesional)].filter(Boolean) as { id: string; name: string }[] : shop.professionals;
        const out: Record<string, string[]> = {};
        for (const p of pros) {
          const slots = await getOptimizedSlots(shop.id, p.id, fecha, svc.id);
          out[p.name] = [...slots].sort().slice(0, 16);
        }
        return { servicio: svc.name, libres: out };
      },
    }),

    resumen: tool({
      description: 'Cómo va la clínica: lo que IAEVA agendó y recuperó, en hoy, la semana o el mes.',
      inputSchema: z.object({ periodo: z.enum(['hoy', 'semana', 'mes']) }),
      execute: async ({ periodo }) => {
        const days = periodo === 'hoy' ? 0 : periodo === 'semana' ? 7 : 30;
        const from = periodo === 'hoy' ? at(today, '00:00') : new Date(now.getTime() - days * 86_400_000);
        const r = await computeValueReport(db as never, { shopId: shop.id, timeZone: tz, from, to: now });
        const [done, noShow] = await Promise.all([
          db.appointment.count({ where: { shopId: shop.id, status: 'COMPLETED', startTime: { gte: from, lt: now } } }),
          db.appointment.count({ where: { shopId: shop.id, status: 'NO_SHOW', startTime: { gte: from, lt: now } } }),
        ]);
        return {
          citasAgendadasPorIaeva: r.bookings, valor: formatMinorUnits(r.bookingsValueMinor, shop.currency),
          fueraDeHorario: r.afterHoursBookings, horariosReocupados: r.slotsRefilled, adelantos: r.advanced,
          atendidas: done, ausencias: noShow,
        };
      },
    }),

    bloquear_horario: tool({
      description: 'Bloquea un tramo para que no se reserve (vacaciones, reunión, descanso). Dos pasos: primero sin confirmar.',
      inputSchema: z.object({
        fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        desde: z.string().regex(/^\d{2}:\d{2}$/),
        hasta: z.string().regex(/^\d{2}:\d{2}$/),
        profesional: z.string().optional().describe('Nombre. Sin él, se bloquea a todo el equipo.'),
        motivo: z.string().max(60).optional(),
        confirmado: z.boolean().default(false),
      }),
      execute: async (input) => {
        const start = at(input.fecha, input.desde);
        const end = at(input.fecha, input.hasta);
        if (end <= start) return { error: 'La hora de fin debe ser posterior a la de inicio.' };
        const pro = input.profesional ? findPro(input.profesional) : null;
        if (input.profesional && !pro) return { error: `No encuentro a «${input.profesional}» en el equipo.`, equipo: shop.professionals.map((p) => p.name) };
        const pros = pro ? [pro] : shop.professionals;
        const clashes = await db.appointment.findMany({
          where: { shopId: shop.id, professionalId: { in: pros.map((p) => p.id) }, status: { in: ['SCHEDULED', 'CONFIRMED'] }, startTime: { lt: end }, endTime: { gt: start } },
          select: { clientName: true, startTime: true },
        });
        const g = await gate('bloquear_horario', input, `Bloquear ${fmtDay(start, clock)} de ${fmtTime(start, clock)} a ${fmtTime(end, clock)} para ${pro ? pro.name : 'todo el equipo'}.${clashes.length ? ` Ojo: hay ${clashes.length} cita(s) en ese tramo que NO se cancelan: ${clashes.map((c) => `${c.clientName} ${fmtTime(c.startTime, clock)}`).join(', ')}.` : ''}`);
        if (!g.proceed) return g.result;
        await db.timeBlock.createMany({
          data: pros.map((p) => ({ name: input.motivo || 'Bloqueado por WhatsApp', type: 'BLOCK', startTime: start, endTime: end, professionalId: p.id, source: 'owner_whatsapp' })),
        });
        return { ok: true, bloqueado: `${fmtDay(start, clock)} de ${fmtTime(start, clock)} a ${fmtTime(end, clock)}`, citasEnElTramo: clashes.length };
      },
    }),

    cancelar_cita: tool({
      description: 'Cancela una cita (id de agenda o buscar_paciente). Libera el horario para el llenado de huecos. Dos pasos.',
      inputSchema: z.object({ citaId: z.string(), avisarPaciente: z.boolean().default(true), confirmado: z.boolean().default(false) }),
      execute: async (input) => {
        const a = await db.appointment.findFirst({
          where: { id: input.citaId, shopId: shop.id, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
          select: { id: true, clientName: true, clientWhatsApp: true, startTime: true, endTime: true, professionalId: true, serviceId: true, locationId: true, service: { select: { name: true } } },
        });
        if (!a) return { error: 'No encuentro esa cita activa.' };
        const g = await gate('cancelar_cita', input, `Cancelar la cita de ${a.clientName} (${a.service?.name}) del ${label(a.startTime)}${input.avisarPaciente ? ' y avisarle por WhatsApp' : ' sin avisarle'}.`);
        if (!g.proceed) return g.result;
        await db.appointment.update({ where: { id: a.id }, data: { status: 'CANCELLED', cancelledAt: now } });
        await pushAppointmentChange(db as never, a.id);
        if (input.avisarPaciente) {
          await sendTemplateByPurpose({
            shopId: shop.id, to: a.clientWhatsApp, purpose: 'cancellation',
            variables: { '1': a.service?.name ?? 'tu cita', '2': fmtDay(a.startTime, clock), '3': fmtTime(a.startTime, clock) },
            fallbackText: `Hola. Te confirmamos desde ${shop.name} que tu cita del ${label(a.startTime)} ha quedado cancelada. Si quieres una nueva fecha, respóndenos por aquí.`,
          }).catch(() => null);
        }
        if (a.startTime > now) {
          await releaseSlot(db as never, { shopId: shop.id, professionalId: a.professionalId, serviceId: a.serviceId, locationId: a.locationId, startTime: a.startTime, endTime: a.endTime, reason: 'cancellation', sourceAppointmentId: a.id }, now);
        }
        return { ok: true, cancelada: `${a.clientName}, ${label(a.startTime)}`, pacienteAvisado: input.avisarPaciente };
      },
    }),

    mover_cita: tool({
      description: 'Cambia una cita a otro día y hora (mismo profesional salvo que se indique). Avisa al paciente. Dos pasos.',
      inputSchema: z.object({
        citaId: z.string(),
        fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        hora: z.string().regex(/^\d{2}:\d{2}$/),
        profesional: z.string().optional(),
        confirmado: z.boolean().default(false),
      }),
      execute: async (input) => {
        const a = await db.appointment.findFirst({
          where: { id: input.citaId, shopId: shop.id, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
          select: { id: true, clientName: true, clientWhatsApp: true, startTime: true, endTime: true, professionalId: true, serviceId: true, locationId: true, service: { select: { name: true, duration: true, bufferTime: true } } },
        });
        if (!a) return { error: 'No encuentro esa cita activa.' };
        const pro = input.profesional ? findPro(input.profesional) : null;
        if (input.profesional && !pro) return { error: `No encuentro a «${input.profesional}».` };
        const professionalId = pro?.id ?? a.professionalId;
        const start = at(input.fecha, input.hora);
        if (start <= now) return { error: 'Esa hora ya pasó.' };
        const minutes = a.service.duration + (a.service.bufferTime ?? 0);
        if (!(await fitsAt(db as never, { shopId: shop.id, professionalId, startsAt: start, minutes, ignoreAppointmentId: a.id }))) {
          return { error: `${label(start)} no está libre o cae fuera de horario. Usa horarios_libres para ver opciones.` };
        }
        const g = await gate('mover_cita', input, `Mover la cita de ${a.clientName} (${a.service.name}) del ${label(a.startTime)} al ${label(start)}${pro ? ` con ${pro.name}` : ''}, y avisarle por WhatsApp.`);
        if (!g.proceed) return g.result;
        if (!(await pmsSlotFree(db as never, { shopId: shop.id, professionalId, startsAt: start, minutes, ignoreAppointmentId: a.id }))) {
          return { error: `${label(start)} no está libre en el programa de la clínica. Usa horarios_libres para ver opciones.` };
        }
        await db.appointment.update({
          where: { id: a.id },
          data: {
            startTime: start, endTime: new Date(start.getTime() + minutes * 60_000), professionalId,
            reminder24hSentAt: null, reminder6hSentAt: null, reminder2hSentAt: null, reminder1hSentAt: null,
            confirmationRequestedAt: null, patientConfirmedAt: null,
          },
        });
        await pushAppointmentToCalendar(a.id).catch(() => null);
        await pushAppointmentChange(db as never, a.id);
        await sendTemplateByPurpose({
          shopId: shop.id, to: a.clientWhatsApp, purpose: 'appointment_confirmed',
          variables: { '1': a.clientName.split(/\s+/)[0] || 'qué tal', '2': fmtDay(start, clock), '3': fmtTime(start, clock), '4': a.service.name },
          fallbackText: `Hola, ${a.clientName}. Hemos cambiado tu cita en ${shop.name}: ahora es el ${label(start)}. Si no te viene bien, respóndenos por aquí.`,
        }).catch(() => null);
        if (a.startTime > now) {
          await releaseSlot(db as never, { shopId: shop.id, professionalId: a.professionalId, serviceId: a.serviceId, locationId: a.locationId, startTime: a.startTime, endTime: a.endTime, reason: 'reschedule', sourceAppointmentId: a.id }, now);
        }
        return { ok: true, movida: `${a.clientName}: ${label(start)}` };
      },
    }),
  };

  // Historial corto de la conversación (bandeja), para entender «sí» o «el de las 10».
  const recent = args.conversationId
    ? await db.inboxMessage.findMany({
        where: { shopId: shop.id, conversationId: args.conversationId, body: { not: null } },
        orderBy: { createdAt: 'desc' },
        take: 12,
        select: { direction: true, body: true },
      })
    : [];
  const history: ModelMessage[] = recent.reverse().map((m) => ({ role: m.direction === 'inbound' ? 'user' : 'assistant', content: m.body ?? '' }));
  if (history.length && history[history.length - 1].role === 'user' && history[history.length - 1].content === args.message) history.pop();

  const weekday = new Intl.DateTimeFormat('es', { weekday: 'long', timeZone: tz }).format(now);
  const system = [
    `Eres IAEVA, el asistente de gestión de ${shop.name}. Hablas con el dueño o la dueña de la clínica, no con un paciente.`,
    `Hoy es ${weekday} ${today} (${weekdayOf(today)} = día de la semana, 0 domingo). Zona horaria de la clínica: ${tz}. Todas las fechas y horas que uses son de esa zona.`,
    `Equipo: ${shop.professionals.map((p) => p.name).join(', ') || 'sin profesionales'}.`,
    'Responde en español, breve y directo, en texto plano para WhatsApp (sin markdown ni tablas). Usa las herramientas para cualquier dato: nunca inventes citas, cifras ni horarios.',
    'Para cancelar, mover o bloquear: llama primero a la herramienta sin confirmar, enseña el resumen que devuelve y pregunta. Solo cuando el dueño diga que sí en su siguiente mensaje, repite la herramienta con los mismos datos y confirmado=true.',
    'Si te piden algo que no puedes hacer con tus herramientas (cobros, cambiar precios, mensajes a pacientes sueltos), dilo y sugiere hacerlo desde el panel de IAEVA.',
  ].join('\n');

  let text = '';
  try {
    const result = await generateText({
      model: openai(DEFAULT_MODEL),
      system,
      messages: [...history, { role: 'user', content: args.message }],
      tools,
      stopWhen: stepCountIs(8),
    });
    text = (result.text || '').trim();
  } catch (e) {
    console.error('[owner-assistant]', e instanceof Error ? e.message : e);
    text = 'Ahora mismo no puedo consultar la agenda. Prueba en unos minutos o entra al panel de IAEVA.';
  }
  if (!text) text = 'Hecho.';
  await replyToPatient(db, shop.id, args.phone, text.slice(0, 3500));
}
