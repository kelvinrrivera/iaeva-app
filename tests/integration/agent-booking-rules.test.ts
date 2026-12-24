/**
 * Fallos que sacó la simulación con pacientes: citas duplicadas al moverlas, días
 * equivocados y promesas de «te confirmo» que nadie recibía.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase, createTestPrismaClient, neutraliseProviderCredentials, type EphemeralDatabase,
} from './setup';

const h = vi.hoisted(() => ({ db: null as any, system: '', model: (async () => 'hola') as (tools: any) => Promise<string> }));
vi.mock('@/lib/database', () => ({ get db() { return h.db; } }));
vi.mock('ai', async (orig) => ({
  ...(await orig<typeof import('ai')>()),
  generateText: vi.fn(async ({ tools, system }: any) => { h.system = system; return { text: await h.model(tools), steps: [] }; }),
}));

let eph: EphemeralDatabase; let prisma: PrismaClient; let disconnect: () => Promise<void>;
let buildTools: typeof import('@/lib/whatsapp/agent/tools')['buildTools'];
let runAgent: typeof import('@/lib/whatsapp/agent/run')['runAgent'];
let shopId: string; let pro: string; let srv: string;
const PHONE = '34600000002';
const TZ = 'America/Santo_Domingo';

/** Día laborable a N días, a esa hora de la clínica (UTC-4). */
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const instant = (d: string, t: string) => new Date(`${d}T${t}:00-04:00`);
const ctxOf = (scratch: any = {}, proposed?: any[]) => ({
  shopId, phoneNumber: PHONE, clientId: null, shopTimezone: TZ, shopCountry: 'DO', shopCurrency: 'DOP',
  scratch, pendingInteractive: null, proposed,
}) as any;
const chosen = () => ({ serviceId: srv, serviceName: 'Limpieza', serviceConfirmedByClient: true });
const run = (ctx: any, name: string, input: any = {}) => (buildTools(ctx) as any)[name].execute(input);
const existing = (d: string, t: string) => prisma.appointment.create({ data: {
  shopId, professionalId: pro, serviceId: srv, clientName: 'Ana', clientWhatsApp: PHONE, source: 'whatsapp',
  startTime: instant(d, t), endTime: new Date(instant(d, t).getTime() + 30 * 60_000),
} });
/** Enseña el resumen y, en el mensaje siguiente, el paciente confirma. */
const confirmAndCreate = async (ctx: any, dateTime: string) => {
  const shown = await run(ctx, 'present_confirmation', { dateTime, professionalId: pro });
  const body = ctx.pendingInteractive?.bodyText; ctx.pendingInteractive = null;
  const made = await run(ctx, 'create_appointment', { serviceId: srv, professionalId: pro, dateTime, clientName: 'Ana Ruiz' });
  return { shown, body, made };
};

beforeAll(async () => {
  neutraliseProviderCredentials();
  eph = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: eph.url, DIRECT_URL: eph.url }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(eph.url));
  h.db = prisma;
  ({ buildTools } = await import('@/lib/whatsapp/agent/tools'));
  ({ runAgent } = await import('@/lib/whatsapp/agent/run'));
  shopId = (await prisma.shop.create({ data: { name: 'Clínica Sol', country: 'DO', timezone: TZ, currency: 'DOP', subscriptionStatus: 'ACTIVE' } as any })).id;
  pro = (await prisma.professional.create({ data: { shopId, name: 'Dra. Ana' } })).id;
  srv = (await prisma.service.create({ data: { shopId, name: 'Limpieza', duration: 30, priceMinor: 250000, serviceType: 'CONSULTATION' } })).id;
  for (let d = 0; d < 7; d++) await prisma.shopAvailability.create({ data: { shopId, dayOfWeek: d, startTime: '08:00', endTime: '18:00' } });
  await prisma.fAQ.create({ data: { shopId, question: '¿Aceptan seguro médico?', answer: 'Trabajamos con ARS Humano, Senasa y Palic.', status: 'approved', approvedById: 'x', approvedAt: new Date() } as any });
});
afterAll(async () => { await disconnect?.(); eph?.drop(); });
beforeEach(async () => {
  await prisma.appointment.deleteMany(); await prisma.administrativeCase.deleteMany();
  await prisma.chatHistory.deleteMany(); await prisma.whatsAppConversation.deleteMany(); await prisma.client.deleteMany();
});

describe('mover una cita', () => {
  it('deja una sola cita: la nueva', async () => {
    const old = await existing(day(3), '10:00');
    const ctx = ctxOf();
    expect(await run(ctx, 'reschedule_appointment', { appointmentId: old.id })).toMatchObject({ ok: true });
    expect(await run(ctx, 'find_available_slots', { serviceId: srv, date: day(5), preferredTime: '11:00' }), 'no vuelve a pedir el servicio').toMatchObject({ ok: true });
    const { body, made } = await confirmAndCreate(ctx, `${day(5)}T11:00:00`);
    expect(body).toMatch(/en lugar de/i);
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const all = await prisma.appointment.findMany({ orderBy: { createdAt: 'asc' } });
    expect(all.map((a) => a.status)).toEqual(['CANCELLED', 'SCHEDULED']);
  });

  it('si el horario nuevo se ocupa, conserva la que tenía', async () => {
    const old = await existing(day(3), '10:00');
    const ctx = ctxOf();
    await run(ctx, 'reschedule_appointment', { appointmentId: old.id });
    await run(ctx, 'present_confirmation', { dateTime: `${day(5)}T11:00:00`, professionalId: pro });
    ctx.pendingInteractive = null;
    await prisma.appointment.create({ data: { shopId, professionalId: pro, serviceId: srv, clientName: 'Otro', clientWhatsApp: '34600000009', startTime: instant(day(5), '11:00'), endTime: instant(day(5), '11:30') } });
    expect(await run(ctx, 'create_appointment', { serviceId: srv, professionalId: pro, dateTime: `${day(5)}T11:00:00`, clientName: 'Ana Ruiz' })).toMatchObject({ ok: false, error: 'slot_taken' });
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: old.id } })).status).toBe('SCHEDULED');
  });

  it('elegir otro servicio abandona el cambio y no toca la cita anterior', async () => {
    const old = await existing(day(3), '10:00');
    const other = await prisma.service.create({ data: { shopId, name: 'Blanqueamiento', duration: 30, priceMinor: 900000, serviceType: 'CONSULTATION' } });
    const ctx = ctxOf();
    await run(ctx, 'reschedule_appointment', { appointmentId: old.id });
    await run(ctx, 'lookup_service_by_name', { clientText: 'blanqueamiento' });
    await run(ctx, 'present_confirmation', { dateTime: `${day(5)}T11:00:00`, professionalId: pro });
    ctx.pendingInteractive = null;
    expect((await run(ctx, 'create_appointment', { serviceId: other.id, professionalId: pro, dateTime: `${day(5)}T11:00:00`, clientName: 'Ana Ruiz' })).ok).toBe(true);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: old.id } })).status).toBe('SCHEDULED');
    await prisma.appointment.deleteMany(); await prisma.service.delete({ where: { id: other.id } });
  });

  it('avisa si va a duplicar el mismo servicio sin haber dicho que es un cambio', async () => {
    await existing(day(3), '10:00');
    const ctx = ctxOf(chosen());
    expect(await run(ctx, 'present_confirmation', { dateTime: `${day(5)}T11:00:00`, professionalId: pro })).toMatchObject({ ok: false, error: 'already_has_this_service' });
    expect(await run(ctx, 'present_confirmation', { dateTime: `${day(5)}T11:00:00`, professionalId: pro, additional: true })).toMatchObject({ ok: true });
  });

  it('en modo de aprobación propone crear la nueva y cancelar la anterior', async () => {
    const old = await existing(day(3), '10:00');
    const proposed: any[] = []; const ctx = ctxOf({}, proposed);
    await run(ctx, 'reschedule_appointment', { appointmentId: old.id });
    expect((await confirmAndCreate(ctx, `${day(5)}T11:00:00`)).made.ok).toBe(true);
    expect(proposed.map((a) => a.type)).toEqual(['create', 'cancel']);
  });
});

describe('solo se reserva lo que el paciente vio y confirmó', () => {
  it('el resumen lo escribe el sistema, con el día y la hora de verdad', async () => {
    const ctx = ctxOf(chosen());
    const { body, made } = await confirmAndCreate(ctx, `${day(4)}T09:30:00`);
    const weekday = new Intl.DateTimeFormat('es', { weekday: 'long', timeZone: 'UTC' }).format(new Date(day(4)));
    expect(body).toContain('Limpieza'); expect(body).toContain('Dra. Ana');
    expect(body).toContain(weekday); expect(body).toMatch(/9:30/);
    expect(made.ok).toBe(true);
    expect((await prisma.appointment.findFirstOrThrow()).startTime).toEqual(instant(day(4), '09:30'));
  });

  it('no crea la cita sin haber enseñado el resumen', async () => {
    const r = await run(ctxOf(chosen()), 'create_appointment', { serviceId: srv, professionalId: pro, dateTime: `${day(4)}T09:30:00`, clientName: 'Ana Ruiz' });
    expect(r).toMatchObject({ ok: false, error: 'not_confirmed_by_client' });
    expect(await prisma.appointment.count()).toBe(0);
  });

  it('no crea una hora distinta de la enseñada, ni en el mismo mensaje en que la enseña', async () => {
    const ctx = ctxOf(chosen());
    await run(ctx, 'present_confirmation', { dateTime: `${day(4)}T09:30:00`, professionalId: pro });
    const create = (t: string) => run(ctx, 'create_appointment', { serviceId: srv, professionalId: pro, dateTime: `${day(4)}T${t}:00`, clientName: 'Ana Ruiz' });
    expect(await create('09:30'), 'aún no ha contestado').toMatchObject({ ok: false });
    ctx.pendingInteractive = null;
    expect(await create('10:30')).toMatchObject({ ok: false, error: 'not_confirmed_by_client' });
    expect(await prisma.appointment.count()).toBe(0);
  });

  it('no enseña un horario ocupado', async () => {
    await prisma.appointment.create({ data: { shopId, professionalId: pro, serviceId: srv, clientName: 'Otro', clientWhatsApp: '34600000009', startTime: instant(day(4), '09:30'), endTime: instant(day(4), '10:00') } });
    expect(await run(ctxOf(chosen()), 'present_confirmation', { dateTime: `${day(4)}T09:30:00`, professionalId: pro })).toMatchObject({ ok: false, error: 'slot_not_available' });
  });

  it('acepta una hora libre aunque no estuviera entre las nueve de la lista', async () => {
    const ctx = ctxOf(chosen());
    const slots = await run(ctx, 'find_available_slots', { serviceId: srv, date: day(4), preferredTime: '08:00' });
    expect(slots.slots).not.toContain('16:00'); expect(slots.requestedTimeAvailable).toBe(true); expect(slots.note).toMatch(/preferredTime/);
    expect((await confirmAndCreate(ctx, `${day(4)}T16:00:00`)).made.ok).toBe(true);
  });
});

describe('lo que no sabe', () => {
  it('si la clínica ya lo tiene respondido, usa esa respuesta', async () => {
    const r = await run(ctxOf(), 'report_knowledge_gap', { topic: 'si aceptan Senasa' });
    expect(r).toMatchObject({ ok: false, error: 'maybe_already_answered' });
    expect(JSON.stringify(r)).toContain('Senasa y Palic');
    expect(await prisma.administrativeCase.count()).toBe(0);
  });

  it('si no lo sabe, el equipo recibe un pendiente de esa conversación, una sola vez', async () => {
    const c = await prisma.whatsAppConversation.create({ data: { shopId, phoneNumber: PHONE, stateJson: '{}' } });
    expect(await run(ctxOf(), 'report_knowledge_gap', { topic: 'si hay parqueo' })).toMatchObject({ ok: true });
    await run(ctxOf(), 'report_knowledge_gap', { topic: 'si hay parqueo techado' });
    const cases = await prisma.administrativeCase.findMany();
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({ conversationId: c.id, reasonCode: 'patient_question' });
    expect(cases[0].nextAction).toContain('si hay parqueo');
  });
});

describe('fotos con texto', () => {
  it('siempre dice quién verá la foto, sin repetirlo', async () => {
    const { withAttachmentNotice } = await import('@/lib/whatsapp/inbound-attachment');
    expect(withAttachmentNotice('¿Qué día?', 'image')).toMatch(/La foto la verá el equipo/);
    expect(withAttachmentNotice('No puedo ver la foto.', 'image')).toBe('No puedo ver la foto.');
  });
});

describe('lo que no se deja al criterio del modelo', () => {
  const talk = (n: string, reply: string) => { h.model = async () => reply; return runAgent({ shopId, phoneNumber: n, clientName: 'Ana', message: 'hola' }); };

  it('la respuesta ya escrita se enseña aunque el modelo diga que la miró; solo la segunda vez anota la duda', async () => {
    const ctx = ctxOf(); const t = buildTools(ctx) as any;
    expect(await t.report_knowledge_gap.execute({ topic: 'si aceptan Mapfre como seguro médico' })).toMatchObject({ ok: false, error: 'maybe_already_answered' });
    expect(await t.report_knowledge_gap.execute({ topic: 'si aceptan Mapfre como seguro médico' })).toMatchObject({ ok: true });
  });

  it('un descuento no se consulta: el precio es el que es', async () => {
    expect(await run(ctxOf(), 'report_knowledge_gap', { topic: 'descuento en limpieza dental' })).toMatchObject({ ok: false, error: 'price_is_fixed' });
    expect(await prisma.administrativeCase.count()).toBe(0);
  });

  it('el precio de algo que la clínica no hace no se consulta: se dice que no lo hace', async () => {
    const ctx = ctxOf(); const t = buildTools(ctx) as any;
    expect(await t.report_knowledge_gap.execute({ topic: 'precio de botox' })).toMatchObject({ ok: false, error: 'maybe_not_offered' });
    expect(await t.report_knowledge_gap.execute({ topic: 'precio de limpieza con seguro' })).toMatchObject({ error: 'maybe_already_answered' });
  });

  it('si promete consultarlo sin avisar a nadie, el sistema avisa al equipo', async () => {
    await talk('34600000201', 'Lo voy a consultar con el equipo y te confirmo.');
    expect(await prisma.administrativeCase.findMany()).toMatchObject([{ reasonCode: 'patient_question' }]);
  });

  describe('no dice que hay cita si no la hay', () => {
    const FALSE = 'Perfecto, queda confirmada la cita de limpieza para el martes a las 9:00 AM. Te esperamos.';
    it('le da otra oportunidad de hacerlo bien', async () => {
      let n = 0;
      h.model = async (t) => {
        if (n++ === 0) return FALSE;
        await t.lookup_service_by_name.execute({ clientText: 'limpieza' });
        await t.present_confirmation.execute({ dateTime: `${day(4)}T09:00:00`, professionalId: pro });
        return '';
      };
      const r = await runAgent({ shopId, phoneNumber: '34600000301', clientName: 'Ana', message: 'limpieza el martes a las 9' });
      expect(n).toBe(2); expect(r.interactive?.kind).toBe('buttons'); expect(r.message).not.toMatch(/queda confirmada/);
    });
    it('si insiste, el paciente recibe la verdad', async () => {
      const r = await talk('34600000302', FALSE);
      expect(r.message).not.toMatch(/queda confirmada/); expect(r.message).toMatch(/todavía no/i);
    });
    it('sí puede hablar de una cita que existe, pero no de otra hora', async () => {
      await prisma.appointment.create({ data: { shopId, professionalId: pro, serviceId: srv, clientName: 'Ana', clientWhatsApp: '34600000303', startTime: instant(day(4), '09:00'), endTime: instant(day(4), '09:30') } });
      expect((await talk('34600000303', FALSE)).message).toContain('queda confirmada');
      expect((await talk('34600000303', FALSE.replace('9:00', '11:00'))).message).toMatch(/todavía no/i);
    });
    it('no confunde el lenguaje provisional con una reserva', async () => {
      const text = 'Te lo dejo listo. En cuanto me digas que sí, queda reservada.';
      expect((await talk('34600000304', text)).message).toContain('dejo listo');
    });
  });

  it('la hora que escribió el paciente manda aunque el modelo olvide pasarla', async () => {
    let r: any; h.model = async (t) => { await t.lookup_service_by_name.execute({ clientText: 'limpieza' }); r = await t.find_available_slots.execute({ serviceId: srv, date: day(4), professionalId: pro }); return 'ok'; };
    await runAgent({ shopId, phoneNumber: '34600000305', clientName: 'Ana', message: 'mejor a las 2:30 de la tarde' });
    expect(r.requestedTimeAvailable).toBe(true); expect(r.slots[0]).toBe('14:30');
  });

  it('no enseña los datos de una herramienta', async () => {
    const r = await talk('34600000306', '{"serviceId":"seed-srv-1","clientName":"mamá","forSomeoneElse":true}No pude crearla: ¿cómo se llama su mamá?');
    expect(r.message).not.toMatch(/serviceId|[{}]/); expect(r.message).toContain('¿cómo se llama su mamá?');
  });

  describe('la hora que pide, contra la agenda de verdad', () => {
    const asks = async (phone: string, message: string, extra = {}) => {
      let asked = 0; h.model = async () => { asked++; return 'A esa hora ya cerramos.'; };
      await prisma.whatsAppConversation.create({ data: { shopId, phoneNumber: phone, stateJson: JSON.stringify({ collected: { ...chosen(), professionalId: pro, lastSlotsDate: day(4), lastSlotsOffered: ['09:00'], ...extra } }) } });
      return { r: await runAgent({ shopId, phoneNumber: phone, clientName: 'Ana', message }), asked };
    };
    it('si está libre, enseña el resumen sin que el modelo pueda negarla', async () => {
      const { r, asked } = await asks('34600000311', '¿Tienen a las 2:00 PM?');
      expect(asked).toBe(0); expect(r.message).toMatch(/2:00/); expect(r.interactive?.kind).toBe('buttons');
    });
    it.each(['No puedo a las 9:00 am', 'mejor el viernes a las 2:00 pm', 'cancela la de las 2:00 pm', 'el 12 de enero a las 2:00 pm', 'mañana a las 2:00 pm', 'cuánto cuesta la de las 2:00 pm?'])('no se precipita con «%s»', async (m) => {
      const { r } = await asks(`3460000032${m.length}`, m); expect(r.interactive).toBeUndefined();
    });
    it('al modelo se le dice si está libre o no', async () => {
      await asks('34600000312', 'mejor otra cosa, no sé si a las 2:00 pm');
      expect(h.system).toMatch(/14:00.*LIBRE/);
    });
  });

  it('entiende «blanquearme» y el modelo puede poner delante lo que encaja', async () => {
    const w = await prisma.service.create({ data: { shopId, name: 'Blanqueamiento dental', duration: 30, priceMinor: 990000, serviceType: 'CONSULTATION' } });
    expect(await run(ctxOf(), 'lookup_service_by_name', { clientText: 'quiero blanquearme los dientes' })).toMatchObject({ ok: true, service: { id: w.id } });
    const ctx = ctxOf(); await run(ctx, 'present_service_picker', { bodyText: '¿Cuál?', relevantServiceIds: [w.id] });
    expect(ctx.pendingInteractive.sections[0].rows[0].id).toBe(`service:${w.id}`);
    await prisma.service.delete({ where: { id: w.id } });
  });

  it('una respuesta normal no crea pendientes', async () => {
    await talk('34600000202', '¿Confirmas la cita? Si quieres, te aviso cuando se libere un horario antes.');
    expect(await prisma.administrativeCase.count()).toBe(0);
  });

  it('nunca dice «hueco»', async () => {
    expect((await talk('34600000203', 'Hoy no nos quedan huecos. El próximo hueco es mañana.')).message).toContain('no nos quedan horarios. El próximo horario es mañana');
  });

  it('un parentesco no es un nombre', async () => {
    const ctx = ctxOf(chosen());
    await run(ctx, 'present_confirmation', { dateTime: `${day(4)}T09:30:00`, professionalId: pro }); ctx.pendingInteractive = null;
    expect(await run(ctx, 'create_appointment', { serviceId: srv, professionalId: pro, dateTime: `${day(4)}T09:30:00`, clientName: 'mamá de Joel Marte', forSomeoneElse: true })).toMatchObject({ ok: false, error: 'client_name_required' });
  });
});

describe('lo que ve el modelo y el paciente', () => {
  // Un teléfono por prueba: el historial se guarda sin esperar y podría llegar a la siguiente.
  let n = 0;
  const say = (message: string) => runAgent({ shopId, phoneNumber: `3460000010${n++}`, clientName: 'Ana', message });

  it('tiene el calendario delante: no calcula en qué día cae una fecha', async () => {
    await say('viernes 8');
    const d = new Date(`${day(15)}T12:00:00Z`);
    const label = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d).replace(',', '');
    expect(h.system).toContain(`${label} = ${day(15)}`);
  });

  it('una respuesta de seguridad también dice que es una IA, sin retrasar lo urgente', async () => {
    const r = await say('me sacaron una muela y no para de sangrar, mucha sangre');
    expect(r.policyAction).toBeTruthy();
    expect(r.message).toMatch(/\bIA\b/);
    expect(r.message.indexOf('911')).toBeLessThan(r.message.search(/\bIA\b/));
  });

  it('con más de diez servicios, dice que hay más', async () => {
    await prisma.service.createMany({ data: Array.from({ length: 11 }, (_, i) => ({ shopId, name: `Extra ${i}`, duration: 30, priceMinor: 300000 + i, serviceType: 'CONSULTATION' })) as any });
    const ctx = ctxOf();
    const r = await run(ctx, 'present_service_picker', { bodyText: '¿Qué servicio?' });
    expect(ctx.pendingInteractive.sections[0].rows).toHaveLength(10);
    expect(ctx.pendingInteractive.bodyText).toMatch(/más servicios/i);
    expect(r).toMatchObject({ presented: 10 });
    await prisma.service.deleteMany({ where: { name: { startsWith: 'Extra' } } });
  });
});

describe('roces que cortaban la reserva', () => {
  const tap = async (payload: string, collected: any) => {
    await prisma.whatsAppConversation.create({ data: { shopId, phoneNumber: PHONE, stateJson: JSON.stringify({ collected }) } });
    return runAgent({ shopId, phoneNumber: PHONE, clientName: 'Ana', message: '[ACCIÓN DEL CLIENTE]', verifiedPayloadId: payload });
  };

  it('tocar una hora enseña el resumen sin depender del modelo', async () => {
    let asked = 0; h.model = async () => { asked++; return 'mañana confirmas'; };
    const r = await tap('slot:09:30', { ...chosen(), professionalId: pro, lastSlotsDate: day(4), lastSlotsOffered: ['09:30'] });
    expect(asked).toBe(0);
    expect(r.interactive?.kind).toBe('buttons');
    expect(r.message).toMatch(/9:30/);
    const saved = JSON.parse((await prisma.whatsAppConversation.findFirstOrThrow()).stateJson);
    expect(saved.collected.confirmShown).toContain(instant(day(4), '09:30').toISOString());
  });

  it('sabe todas las horas libres del día, no solo las nueve que caben en la lista', async () => {
    const ctx = ctxOf(chosen());
    const r = await run(ctx, 'find_available_slots', { serviceId: srv, date: day(4), professionalId: pro, preferredTime: '09:00' });
    expect(r.slots).not.toContain('14:00'); expect(r.allFree).toBe('08:00–17:30');
    await prisma.whatsAppConversation.create({ data: { shopId, phoneNumber: PHONE, stateJson: JSON.stringify({ collected: ctx.scratch }) } });
    await runAgent({ shopId, phoneNumber: PHONE, clientName: 'Ana', message: '¿qué otras horas hay?' });
    expect(h.system).toContain('08:00–17:30');
  });

  it('si dice que le da igual con quién, no se le vuelve a preguntar', async () => {
    let r: any; h.model = async (t) => { r = await t.present_professional_picker.execute({ bodyText: '¿Con quién?' }); return 'ok'; };
    await runAgent({ shopId, phoneNumber: PHONE, clientName: 'Ana', message: 'Me da igual el doctor' });
    expect(r).toMatchObject({ ok: false, error: 'any_professional_is_fine' });
  });

  it('si esa hora ya se ocupó, lo resuelve el modelo', async () => {
    await prisma.appointment.create({ data: { shopId, professionalId: pro, serviceId: srv, clientName: 'Otro', clientWhatsApp: '34600000009', startTime: instant(day(4), '09:30'), endTime: instant(day(4), '10:00') } });
    h.model = async () => 'Esa hora se acaba de ocupar.';
    const r = await tap('slot:09:30', { ...chosen(), professionalId: pro, lastSlotsDate: day(4), lastSlotsOffered: ['09:30'] });
    expect(r.message).toContain('se acaba de ocupar'); expect(r.interactive).toBeUndefined();
  });

  it('«me da igual con quién»: busca en todo el equipo y asigna a quien está libre', async () => {
    const second = (await prisma.professional.create({ data: { shopId, name: 'Dr. Luis' } })).id;
    await prisma.appointment.create({ data: { shopId, professionalId: pro, serviceId: srv, clientName: 'Otro', clientWhatsApp: '34600000009', startTime: instant(day(4), '09:30'), endTime: instant(day(4), '10:00') } });
    const ctx = ctxOf(chosen());
    await run(ctx, 'present_professional_picker', { bodyText: '¿Con quién?' });
    expect(ctx.pendingInteractive.sections[0].rows[0]).toMatchObject({ id: 'professional:any' });
    ctx.pendingInteractive = null; ctx.scratch.professionalId = 'any';
    const slots = await run(ctx, 'find_available_slots', { serviceId: srv, date: day(4), preferredTime: '09:30' });
    expect(slots).toMatchObject({ ok: true, requestedTimeAvailable: true });
    await run(ctx, 'present_confirmation', { dateTime: `${day(4)}T09:30:00` });
    expect(ctx.pendingInteractive.bodyText).toContain('Dr. Luis');
    ctx.pendingInteractive = null;
    expect((await run(ctx, 'create_appointment', { serviceId: srv, professionalId: 'any', dateTime: `${day(4)}T09:30:00`, clientName: 'Ana Ruiz' })).ok).toBe(true);
    expect((await prisma.appointment.findFirstOrThrow({ where: { clientWhatsApp: PHONE } })).professionalId).toBe(second);
    await prisma.appointment.deleteMany(); await prisma.professional.delete({ where: { id: second } });
  });

  it('la cita para otra persona no le cambia el nombre a quien escribe', async () => {
    await prisma.client.create({ data: { shopId, phoneNumber: PHONE, name: 'Joel Marte' } });
    const ctx = ctxOf(chosen());
    await run(ctx, 'present_confirmation', { dateTime: `${day(4)}T09:30:00`, professionalId: pro });
    ctx.pendingInteractive = null;
    await run(ctx, 'create_appointment', { serviceId: srv, professionalId: pro, dateTime: `${day(4)}T09:30:00`, clientName: 'Altagracia Marte', forSomeoneElse: true });
    expect((await prisma.appointment.findFirstOrThrow()).clientName).toBe('Altagracia Marte');
    expect((await prisma.client.findFirstOrThrow({ where: { phoneNumber: PHONE } })).name).toBe('Joel Marte');
  });

  it('si acaba de decir el servicio, no le enseña otra vez la lista', async () => {
    const ctx = ctxOf(); const t = buildTools(ctx) as any;
    await t.lookup_service_by_name.execute({ clientText: 'limpieza' });
    expect(await t.present_service_picker.execute({ bodyText: '¿Cuál?' })).toMatchObject({ ok: false, error: 'service_already_known' });
  });

  it('si pasa a una persona, no deja además una pregunta que nadie va a contestar', async () => {
    await prisma.whatsAppConversation.create({ data: { shopId, phoneNumber: PHONE, stateJson: '{}' } });
    const ctx = ctxOf(); const tools = buildTools(ctx) as any;
    await tools.escalate_to_human.execute({ reason: 'complex_query' });
    expect(await tools.present_service_picker.execute({ bodyText: '¿Qué servicio?' })).toMatchObject({ ok: false, error: 'already_escalated' });
    expect(ctx.pendingInteractive).toBeNull();
  });

  it('recuerda que pidió trato de usted, y el aviso de IA no tutea', async () => {
    h.model = async () => 'Con gusto.';
    const r = await runAgent({ shopId, phoneNumber: PHONE, clientName: 'Ana', message: 'Le agradecería que me trate de usted' });
    expect(r.message).not.toMatch(/\b(te|dime|dímelo|prefieres)\b/i);
    h.model = async () => 'Hecho. Te esperamos.';
    expect((await runAgent({ shopId, phoneNumber: PHONE, clientName: 'Ana', message: 'Una consulta' })).message).toContain('Le esperamos');
    expect(h.system).toMatch(/pidió que le hables de "usted"/);
  });

  it('si el nombre del servicio es ambiguo, los parecidos salen primero y enteros', async () => {
    await prisma.service.createMany({ data: [
      { shopId, name: 'Limpieza dental (profilaxis)', duration: 30, priceMinor: 900000, serviceType: 'CONSULTATION' },
      { shopId, name: 'Revisión', duration: 30, priceMinor: 0, serviceType: 'CONSULTATION' },
    ] as any });
    const ctx = ctxOf(); const tools = buildTools(ctx) as any;
    expect(await tools.lookup_service_by_name.execute({ clientText: 'limpi' })).toMatchObject({ ok: false, error: 'ambiguous_match' });
    await tools.present_service_picker.execute({ bodyText: '¿Cuál?' });
    const rows = ctx.pendingInteractive.sections[0].rows;
    expect(rows.slice(0, 2).every((r: any) => /^Limpieza/.test(r.title))).toBe(true);
    expect(rows.find((r: any) => r.title.endsWith('…')).description).toContain('Limpieza dental (profilaxis)');
    await prisma.service.deleteMany({ where: { id: { not: srv } } });
  });
});
