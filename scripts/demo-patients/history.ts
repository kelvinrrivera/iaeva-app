/**
 * Histórico ficticio de la clínica de demostración: ocho semanas pasadas y tres próximas.
 * Los teléfonos son 849-555-01XX: números de ficción, y se borran por ese rango.
 */
import type { PrismaClient } from '@prisma/client';

const PEOPLE = 100;
const phoneOf = (n: number) => `1849555${String(100 + n).padStart(4, '0')}`;
const RANGE = Array.from({ length: PEOPLE }, (_, n) => phoneOf(n));
const DAY = 86_400_000;
const PROS = ['seed-pro-1', 'seed-pro-2', 'seed-pro-3', 'seed-pro-4'];
/** Servicio y peso: lo habitual es limpieza y consulta; una corona, de vez en cuando. */
const MIX: Array<[string, number]> = [
  ['seed-srv-1', 20], ['seed-srv-2', 26], ['seed-srv-3', 16], ['seed-srv-4', 8], ['seed-srv-5', 5],
  ['seed-srv-6', 7], ['seed-srv-7', 11], ['seed-srv-8', 2], ['seed-srv-9', 5],
];
const CLOSED = new Set(['12-24', '12-25', '01-01', '01-06', '11-09']);
const FIRST = ['Altagracia', 'Yudelka', 'Rafael', 'Miguelina', 'Starlin', 'Dahiana', 'Wilkin', 'Noelia', 'Ramón', 'Yahaira', 'Emilio', 'Katherine', 'Juan Carlos', 'Mercedes', 'Anyelina', 'Pedro', 'Solange', 'Víctor', 'Perla', 'Domingo', 'Luisanna', 'Héctor', 'Massiel', 'Freddy', 'Ivelisse'];
const LAST = ['Peralta', 'De la Cruz', 'Santana', 'Reynoso', 'Mateo', 'Encarnación', 'Tavárez', 'Ureña', 'Montero', 'Valdez', 'Paulino', 'Disla', 'Cabrera', 'Familia', 'Lantigua', 'Severino', 'Brito', 'Abreu', 'Cuevas'];

/** Azar repetible: dos ejecuciones dejan los mismos datos. */
function random(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export async function cleanHistory(db: PrismaClient, shopId: string): Promise<number> {
  const w = { shopId, clientWhatsApp: { in: RANGE } };
  const ids = (await db.appointment.findMany({ where: w, select: { id: true } })).map((a) => a.id);
  await db.$transaction([
    db.outcomeEvent.deleteMany({ where: { shopId, sourceType: 'appointment', sourceId: { in: ids } } }),
    db.slotRelease.deleteMany({ where: { shopId, sourceAppointmentId: { in: ids } } }),
    db.appointmentService.deleteMany({ where: { appointmentId: { in: ids } } }),
    db.appointment.deleteMany({ where: { ...w, id: { in: ids } } }),
    db.client.deleteMany({ where: { shopId, phoneNumber: { in: RANGE } } }),
  ]);
  return ids.length;
}

export async function seedHistory(db: PrismaClient, shopId: string) {
  await cleanHistory(db, shopId);
  const rnd = random(20261224); const pick = <T,>(l: T[]) => l[Math.floor(rnd() * l.length)];
  const now = new Date();
  const services = new Map((await db.service.findMany({ where: { shopId } })).map((s) => [s.id, s]));
  const weights = MIX.flatMap(([id, n]) => Array<string>(n).fill(id));

  const names = new Set<string>();
  while (names.size < PEOPLE) names.add(`${pick(FIRST)} ${pick(LAST)} ${pick(LAST)}`);
  const people = [...names].map((name, n) => ({ id: `demo-cli-${n}`, name, phone: phoneOf(n) }));

  // Lo que ya hay en la agenda no se toca ni se pisa.
  const busy = new Map<string, Array<[number, number]>>(PROS.map((p) => [p, []]));
  for (const a of await db.appointment.findMany({
    where: { shopId, status: { not: 'CANCELLED' }, startTime: { gte: new Date(now.getTime() - 60 * DAY) } },
    select: { professionalId: true, startTime: true, endTime: true },
  })) busy.get(a.professionalId)?.push([a.startTime.getTime(), a.endTime.getTime()]);

  const appts: any[] = []; const events: any[] = [];
  const today = Date.parse(new Date(now.getTime() - 4 * 3_600_000).toISOString().slice(0, 10));
  for (let d = -56; d <= 21; d++) {
    const date = new Date(today + d * DAY); const iso = date.toISOString().slice(0, 10); const dow = date.getUTCDay();
    if (dow === 0 || CLOSED.has(iso.slice(5))) continue;
    // La clínica va creciendo un poco, y las próximas semanas aún se están llenando.
    const base = dow === 6 ? 4 : 7 + (d + 56) / 20;
    const wanted = Math.round((d > 0 ? base * Math.max(0.25, 0.8 - d / 35) : base) * (0.8 + rnd() * 0.4));
    for (let made = 0, tries = 0; made < wanted && tries < 80; tries++) {
      const s = services.get(pick(weights)); if (!s) continue;
      const pro = pick(PROS); const occupied = s.duration + s.bufferTime;
      const close = dow === 6 ? 13 * 60 : 18 * 60;
      const min = 480 + Math.floor((rnd() * (close - occupied - 480)) / 15) * 15;
      const start = Date.parse(`${iso}T00:00:00-04:00`) + min * 60_000; const end = start + occupied * 60_000;
      if (busy.get(pro)!.some(([a, b]) => start < b && end > a)) continue;
      const who = pick(people); const past = end < now.getTime(); const r = rnd();
      const status = past ? (r < 0.83 ? 'COMPLETED' : r < 0.9 ? 'NO_SHOW' : 'CANCELLED') : r < 0.55 ? 'CONFIRMED' : 'SCHEDULED';
      if (status !== 'CANCELLED') busy.get(pro)!.push([start, end]);
      const createdAt = new Date(Math.min(start - (1 + rnd() * 12) * DAY, now.getTime() - rnd() * 2 * DAY));
      const id = `demo-apt-${appts.length}`; const startTime = new Date(start);
      const paid = status === 'COMPLETED' && s.priceMinor > 0 && rnd() < 0.95;
      const q = rnd();
      appts.push({
        id, shopId, clientId: who.id, clientName: who.name, clientWhatsApp: who.phone, professionalId: pro, serviceId: s.id,
        startTime, endTime: new Date(end), status, createdAt,
        source: q < 0.62 ? 'whatsapp' : q < 0.82 ? 'web' : 'manual',
        ...(status === 'CANCELLED' ? { cancelledAt: new Date(Math.max(createdAt.getTime(), start - rnd() * 2 * DAY)) } : {}),
        ...(paid ? { paidAt: new Date(end), paidAmountMinor: s.priceMinor, paymentMethod: pick(['CASH', 'CARD', 'CARD', 'TRANSFER']) } : {}),
        ...(status === 'CONFIRMED' ? { patientConfirmedAt: new Date(createdAt.getTime() + 3_600_000) } : {}),
        // Ya «avisadas»: ninguna tarea automática debe intentar escribirles.
        reminder24hSentAt: now, reminder6hSentAt: now, reminder2hSentAt: now, reminder1hSentAt: now, recallSentAt: now,
        confirmationRequestedAt: createdAt, advanceOptIn: false,
      });
      const event = (kind: string, occurredAt: Date, extra = {}) =>
        events.push({ shopId, kind, sourceType: 'appointment', sourceId: id, occurredAt, costMinor: 0, ...extra });
      event('booking', startTime);
      if (status === 'COMPLETED') event('attendance', startTime);
      if (paid) event('payment', new Date(end), { amountMinor: s.priceMinor, currency: 'DOP' });
      made++;
    }
  }
  const visits = (id: string) => appts.filter((a) => a.clientId === id && a.status === 'COMPLETED').length;
  const since = (id: string) => appts.filter((a) => a.clientId === id).map((a) => a.createdAt).sort((a, b) => a - b)[0] ?? now;
  await db.$transaction([
    db.client.createMany({ data: people.map((p) => ({ id: p.id, shopId, name: p.name, phoneNumber: p.phone, visitCount: visits(p.id), createdAt: since(p.id), reactivationSentAt: now })) }),
    db.appointment.createMany({ data: appts }),
    db.outcomeEvent.createMany({ data: events }),
  ]);
  const count = (s: string) => appts.filter((a) => a.status === s).length;
  return { pacientes: people.length, citas: appts.length, completadas: count('COMPLETED'), ausencias: count('NO_SHOW'), canceladas: count('CANCELLED'), proximas: appts.filter((a) => a.startTime > now).length };
}

/** Reparte por los últimos días las conversaciones de hoy que no hablan de «hoy» o «mañana». */
export async function spreadConversations(db: PrismaClient, shopId: string, phones: string[]): Promise<number> {
  const fresh = await db.whatsAppConversation.findMany({ where: { shopId, phoneNumber: { in: phones }, lastActivityAt: { gt: new Date(Date.now() - 12 * 3_600_000) } }, orderBy: { phoneNumber: 'asc' } });
  let moved = 0;
  for (const [n, c] of fresh.entries()) {
    const messages = await db.inboxMessage.findMany({ where: { shopId, conversationId: c.id }, select: { id: true, body: true, createdAt: true, sentAt: true } });
    const relative = messages.some((m) => /\b(hoy|ayer|viernes 25|(?<!la )(?<!de la )mañana)\b/i.test(m.body ?? ''));
    if (relative || n % 4 === 0) continue;
    const back = ((n % 4) * DAY) + (n % 7) * 71 * 60_000;
    const shift = (d: Date | null) => (d ? new Date(d.getTime() - back) : null);
    const chat = await db.chatHistory.findMany({ where: { shopId, phoneNumber: c.phoneNumber }, select: { id: true, createdAt: true } });
    const booked = await db.appointment.findMany({ where: { shopId, clientWhatsApp: c.phoneNumber }, select: { id: true, createdAt: true } });
    await db.$transaction([
      ...messages.map((m) => db.inboxMessage.update({ where: { id: m.id }, data: { createdAt: shift(m.createdAt)!, sentAt: shift(m.sentAt) } })),
      ...chat.map((m) => db.chatHistory.update({ where: { id: m.id }, data: { createdAt: shift(m.createdAt)! } })),
      ...booked.map((a) => db.appointment.update({ where: { id: a.id }, data: { createdAt: shift(a.createdAt)! } })),
      db.whatsAppConversation.update({ where: { id: c.id }, data: { lastActivityAt: shift(c.lastActivityAt)!, createdAt: shift(c.createdAt)!, humanTookOverAt: shift(c.humanTookOverAt) } }),
    ]);
    moved++;
  }
  return moved;
}
