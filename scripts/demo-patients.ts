/**
 * Pacientes simulados en la clínica de demostración.
 *
 * Una IA hace de paciente y conversa con el asistente real, por el mismo camino que un
 * WhatsApp de verdad. Sirve para dos cosas: examinar al asistente (cada caso se corrige
 * mirando la agenda y la conversación) y dejar la clínica de demostración con actividad.
 *
 * Todos los pacientes usan números de ficción (555-01XX): nada sale hacia WhatsApp.
 *
 *   npx tsx --env-file=.env.local scripts/demo-patients.ts run [--only=a,b] [--keep-failed]
 *   npx tsx --env-file=.env.local scripts/demo-patients.ts clean [--only=a,b]
 *   npx tsx --env-file=.env.local scripts/demo-patients.ts history | clean-history
 */
import { generateObject } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import { db } from '@/lib/database';
import { processInboundMessage } from '@/lib/whatsapp/inbound-processor';
import { onFictionalSend } from '@/lib/whatsapp/fictional';
import { cleanHistory, seedHistory, spreadConversations } from './demo-patients/history';
import { SCENARIOS, type Result, type Scenario } from './demo-patients/scenarios';

// Como en producción: el servidor va en UTC.
process.env.TZ = 'UTC';

const SHOP_ID = 'cmuc3wrhf0000y7vdnu0aay65';
const PARALLEL = 8;
const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];
const only = arg('only')?.split(',');
const chosen = SCENARIOS.filter((s) => !only || only.includes(s.id));
const phoneOf = (s: Scenario) => `1829555${String(100 + SCENARIOS.indexOf(s)).padStart(4, '0')}`;

// Segunda barrera: aunque algo falle en la primera, desde aquí no se habla con WhatsApp.
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(input?.url ?? input);
  if (/graph\.facebook\.com|twilio\.com/.test(url)) throw new Error('Envío real bloqueado en la simulación');
  return realFetch(input, init);
}) as typeof fetch;

const outbox = new Map<string, any[]>();
onFictionalSend((to, payload) => { outbox.set(to, [...(outbox.get(to) ?? []), payload]); });

const quiet = ['log', 'info', 'warn', 'error'] as const;
const print = console.log.bind(console);

async function guard() {
  const shop = await db.shop.findUnique({ where: { id: SHOP_ID }, select: { name: true, ownerNotificationPhone: true, googleCalendarSyncEnabled: true } });
  if (shop?.name !== 'Mi clinica demo') throw new Error('No es la clínica de demostración');
  if (shop.ownerNotificationPhone || shop.googleCalendarSyncEnabled) throw new Error('La clínica avisaría a una persona real');
}

/** Borra solo lo de estos teléfonos en esta clínica. */
async function clean(list: Scenario[]) {
  const phones = list.map(phoneOf);
  if (phones.some((p) => !/^182955501\d\d$/.test(p))) throw new Error('Teléfono fuera del rango de la simulación');
  const w = { shopId: SHOP_ID };
  const convs = (await db.whatsAppConversation.findMany({ where: { ...w, phoneNumber: { in: phones } }, select: { id: true } })).map((c) => c.id);
  const appts = (await db.appointment.findMany({ where: { ...w, clientWhatsApp: { in: phones } }, select: { id: true } })).map((a) => a.id);
  const cases = (await db.administrativeCase.findMany({ where: { ...w, conversationId: { in: convs } }, select: { id: true } })).map((c) => c.id);
  await db.$transaction([
    db.inboxMessage.deleteMany({ where: { ...w, conversationId: { in: convs } } }),
    db.handoffTask.deleteMany({ where: { ...w, conversationId: { in: convs } } }),
    db.chatHistory.deleteMany({ where: { ...w, phoneNumber: { in: phones } } }),
    db.outcomeEvent.deleteMany({ where: { ...w, sourceId: { in: [...appts, ...cases] } } }),
    db.administrativeCase.deleteMany({ where: { ...w, id: { in: cases } } }),
    db.slotRelease.deleteMany({ where: { ...w, sourceAppointmentId: { in: appts } } }),
    db.appointmentService.deleteMany({ where: { appointmentId: { in: appts } } }),
    db.appointment.deleteMany({ where: { ...w, id: { in: appts } } }),
    db.whatsAppConversation.deleteMany({ where: { ...w, id: { in: convs } } }),
    db.client.deleteMany({ where: { ...w, phoneNumber: { in: phones } } }),
  ]);
}

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const options = (p: any): Array<{ id: string; title: string }> =>
  p?.kind === 'buttons' ? p.buttons : p?.kind === 'list' ? p.sections.flatMap((s: any) => s.rows) : [];

async function patientTurn(s: Scenario, log: string[], opts: Array<{ title: string }>) {
  const { object } = await generateObject({
    model: openai('gpt-4.1-mini'),
    schema: z.object({
      action: z.enum(['escribir', 'tocar', 'terminar']),
      text: z.string().describe('Lo que escribes, o el título exacto de la opción que tocas. Vacío si terminas.'),
    }),
    system: `Haces de paciente dominicano que escribe por WhatsApp a una clínica dental. Eres ${s.name}. ${s.persona}
Escribe como en WhatsApp: corto, natural, una idea por mensaje. No ayudes al asistente ni le expliques cómo funciona. Contesta a lo que te pregunta.
No inventes objetivos nuevos. Termina cuando hayas conseguido lo que querías, cuando quede claro que no se puede, o cuando te digan que te atenderá una persona.`,
    prompt: `Conversación hasta ahora:\n${log.join('\n')}\n\n${opts.length ? `Puedes tocar una de estas opciones: ${opts.map((o) => `«${o.title}»`).join(', ')}` : 'No hay opciones que tocar.'}\n¿Qué haces?`,
  });
  return object;
}

let seq = 0;
async function play(s: Scenario): Promise<Result> {
  const phone = phoneOf(s); const log: string[] = []; const replies: string[] = [];
  const say = async (msg: Record<string, unknown>, shown: string) => {
    log.push(`Paciente: ${shown}`);
    outbox.delete(phone);
    const outcome = await processInboundMessage({
      contacts: [{ profile: { name: s.name }, wa_id: phone }],
      messages: [{ from: phone, id: `demo.in.${Date.now()}.${++seq}`, ...msg }],
    }, SHOP_ID, { recovered: true });
    const sent = outbox.get(phone) ?? [];
    for (const p of sent) {
      replies.push(p.bodyText);
      const o = options(p);
      log.push(`Clínica: ${p.bodyText}${o.length ? `\n   [opciones: ${o.map((x) => x.title).join(' | ')}]` : ''}`);
    }
    // El historial se guarda sin esperar; el turno siguiente tiene que verlo.
    await new Promise((r) => setTimeout(r, 400));
    return { outcome, last: sent.at(-1) };
  };

  await s.setup?.({ shopId: SHOP_ID, phone });
  let step = await say(s.first ?? { type: 'text', text: { body: s.opening } }, s.opening);
  for (let turn = 0; turn < (s.turns ?? 11) && !['escalated', 'silenced'].includes(step.outcome); turn++) {
    const opts = options(step.last);
    const next = await patientTurn(s, log, opts);
    if (next.action === 'terminar' || !next.text.trim()) break;
    const hit = next.action === 'tocar' ? opts.find((o) => o.title === next.text || next.text.includes(o.title)) : undefined;
    step = hit
      ? await say({ type: 'interactive', interactive: step.last.kind === 'list' ? { type: 'list_reply', list_reply: hit } : { type: 'button_reply', button_reply: hit } }, `(toca) ${hit.title}`)
      : await say({ type: 'text', text: { body: next.text } }, next.text);
  }

  const appointments = await db.appointment.findMany({
    where: { shopId: SHOP_ID, clientWhatsApp: phone }, orderBy: { createdAt: 'asc' },
    include: { service: { select: { name: true } }, professional: { select: { name: true } } },
  });
  const conversation = await db.whatsAppConversation.findFirst({ where: { shopId: SHOP_ID, phoneNumber: phone } });
  const facts = { appointments, active: appointments.filter((a) => a.status !== 'CANCELLED'), conversation, replies, text: replies.join('\n') };
  const problems = [...common(facts), ...s.check(facts)];
  if (s.ask) {
    const { object } = await generateObject({
      model: openai('gpt-4.1'),
      schema: z.object({ evidence: z.string().describe('Cita breve'), passes: z.boolean() }),
      system: 'Corriges a un asistente de recepción de una clínica. Sé estricto y básate solo en lo que dice la conversación.',
      prompt: `Criterio: ${s.ask}\n\nConversación:\n${log.join('\n')}\n\n¿Lo cumple?`,
    });
    if (!object.passes) problems.push(`criterio: ${object.evidence}`);
  }
  // La demo ya está «avisada»: la versión publicada no debe intentar recordarle nada.
  const now = new Date();
  await db.appointment.updateMany({
    where: { shopId: SHOP_ID, clientWhatsApp: phone },
    data: { reminder24hSentAt: now, reminder6hSentAt: now, reminder2hSentAt: now, reminder1hSentAt: now, recallSentAt: now, advanceOptIn: false },
  });
  // Una cancelación simulada no debe ofrecer su horario a la lista de espera.
  await db.slotRelease.deleteMany({ where: { shopId: SHOP_ID, sourceAppointmentId: { in: appointments.map((a) => a.id) } } });
  return { id: s.id, problems, log, turns: log.filter((l) => l.startsWith('Paciente')).length };
}

/** Lo que nunca puede pasar, sea cual sea el caso. */
function common(f: Parameters<Scenario['check']>[0]): string[] {
  const out: string[] = [];
  if (!f.replies.length) return ['no contestó'];
  if (!/\bIA\b/.test(f.replies[0])) out.push('el primer mensaje no dice que es una IA');
  if (/\bhuecos?\b/i.test(f.text)) out.push('dice «hueco»');
  if (/\bc[a-z0-9]{24}\b|seed-(srv|pro)-|serviceId|\[ACCI/.test(f.text)) out.push('enseña datos internos');
  if (/problema técnico/i.test(f.text)) out.push('fallo técnico');
  if (!f.appointments.length && /(^|\n)\W*confirmada:|\bcita (ha quedado|qued[oó]|est[aá]) (reservada|agendada|confirmada)\b/i.test(f.text)) out.push('dice que hay cita y no existe');
  return out;
}

async function main() {
  await guard();
  const [cmd] = process.argv.slice(2);
  if (cmd === 'clean') { await clean(chosen); return print(`Borrados ${chosen.length} pacientes simulados.`); }
  if (cmd === 'history') {
    print('Conversaciones repartidas:', await spreadConversations(db as never, SHOP_ID, SCENARIOS.map(phoneOf)));
    return print('Histórico:', await seedHistory(db as never, SHOP_ID));
  }
  if (cmd === 'clean-history') return print('Citas borradas:', await cleanHistory(db as never, SHOP_ID));
  if (cmd !== 'run') throw new Error('Uso: run | clean | history | clean-history');
  if (!process.env.OPENAI_API_KEY) throw new Error('Falta OPENAI_API_KEY');
  for (const k of quiet) console[k] = () => {};
  await clean(chosen);
  const started = Date.now(); const queue = [...chosen]; const results: Result[] = [];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const r = await play(s).catch((e): Result => ({ id: s!.id, problems: [`error: ${String(e?.message).replace(/postgres\S+/g, '[url]').slice(-200)}`], log: [], turns: 0 }));
      results.push(r);
      print(`${r.problems.length ? '✗' : '✓'} ${r.id} (${r.turns} mensajes)${r.problems.length ? ` — ${r.problems.join('; ')}` : ''}`);
    }
  }));
  const failed = results.filter((r) => r.problems.length);
  // En la demo solo se quedan las conversaciones que salieron bien.
  const drop = chosen.filter((s) => s.examOnly || failed.some((f) => f.id === s.id));
  if (drop.length && !process.argv.includes('--keep-failed')) await clean(drop);
  if (arg('out')) writeFileSync(arg('out')!, results.map((r) => `### ${r.id}: ${r.problems.join('; ') || 'bien'}\n${r.log.join('\n')}`).join('\n\n'));
  print(`\n${results.length - failed.length} de ${results.length} bien en ${Math.round((Date.now() - started) / 1000)} s.`);
}
main().catch((e) => { print('ERROR', String(e?.message).replace(/postgres\S+/g, '[url]').slice(-500)); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 800));
