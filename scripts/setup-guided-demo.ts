/**
 * Prepara la agenda de la demo guiada en la clínica «IAEVA» (la del WhatsApp de ventas):
 * horario, página de reservas `demo-iaeva` y teléfono que recibe un WhatsApp por reserva.
 *
 * Uso (sin --apply solo enseña lo que cambiaría, no escribe nada):
 *   npx tsx --env-file=<env> scripts/setup-guided-demo.ts --phone=+33... \
 *     [--days=2,3,4,5] [--from=13:00] [--to=16:00] \
 *     [--closed=2026-12-25,2027-01-01] [--apply]
 *
 * También deja la demo en una hora justa: servicio, respuesta sobre la demo y personalidad del
 * asistente. Con --cancel=<id de cita> cancela una reserva de prueba, sin avisar a nadie.
 *
 * Días: 0 domingo … 6 sábado, en hora de Europe/Madrid (la misma que París).
 */
import { db } from '@/lib/database';
import { zonedTimeToInstant } from '@/lib/time/zoned';
import { IAEVA_DEMO_SLUG } from '@/lib/public-booking/online';

const SHOP_ID = '8c15c1be-3064-4523-b5ef-17a4fa03b854';
const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];
const APPLY = process.argv.includes('--apply');
const phone = arg('phone') ?? '';
const days = (arg('days') ?? '2,3,4,5').split(',').map(Number);
const from = arg('from') ?? '13:00';
const to = arg('to') ?? '16:00';
const closed = (arg('closed') ?? '').split(',').filter(Boolean);
const NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const HOURS_QUESTION = '¿Cuál es vuestro horario?';
const DEMO_QUESTION = '¿Cómo es la demo?';
const cancelId = arg('cancel');

/** Quita de la personalidad la duración y el horario antiguos. Falla si el texto ya no es el esperado. */
function updatePersonality(text: string, when: string): string {
  const out = text
    .replace('«Demo de IAEVA» de 10 minutos con Kelvin', '«Demo de IAEVA» de una hora con Kelvin')
    .replace(/^HORARIO: .*$/m, `HORARIO: las demos con Kelvin son ${when} (hora de España), en horas en punto. Ese no es un horario de apertura: por WhatsApp respondes tú a cualquier hora. Nunca digas «abrimos» ni «estamos cerrados».`);
  if (/10 minutos/.test(out) || !out.includes(when)) throw new Error('La personalidad no es la esperada: revísala a mano');
  return out;
}

async function main() {
  if (!/^\+\d{8,15}$/.test(phone)) throw new Error('Falta --phone en formato internacional');
  if (!days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error('--days no válido');
  if (![from, to].every((h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h)) || from >= to) throw new Error('Horas no válidas');
  if (closed.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d)))) throw new Error('--closed no válido');

  const shop = await db.shop.findUnique({
    where: { id: SHOP_ID },
    select: { name: true, timezone: true, bookingSlug: true, chatbotPersonality: true, services: { select: { id: true, name: true, duration: true, bufferTime: true } }, professionals: { select: { id: true, name: true } }, hours: true },
  });
  if (!shop || shop.name !== 'IAEVA') throw new Error('No está la clínica IAEVA');
  if (shop.timezone !== 'Europe/Madrid') throw new Error(`Zona horaria inesperada: ${shop.timezone}`);
  if (shop.professionals.length !== 1) throw new Error('Se esperaba una sola persona en la agenda');
  const professionalId = shop.professionals[0].id;
  if (shop.services.length !== 1 || shop.services[0].name !== 'Demo de IAEVA') throw new Error('Se esperaba un único servicio «Demo de IAEVA»');
  const service = shop.services[0];
  const cancel = cancelId ? await db.appointment.findFirst({ where: { id: cancelId, shopId: SHOP_ID, status: 'SCHEDULED' }, select: { id: true, startTime: true } }) : null;
  if (cancelId && !cancel) throw new Error('No hay ninguna cita pendiente con ese --cancel');

  const list = days.map((d) => NAMES[d]);
  const contiguous = days.every((d, i) => i === 0 || d === days[i - 1] + 1);
  const text = contiguous && list.length > 1 ? `de ${list[0]} a ${list.at(-1)}` : `los ${list.join(', ')}`;
  const personality = updatePersonality(shop.chatbotPersonality ?? '', `${text}, de ${from} a ${to}`);

  const tramos = days.map((d) => `${NAMES[d]} ${from}-${to}`).join(', ');
  console.log('Horario actual:', shop.hours.map((h) => `${NAMES[h.dayOfWeek]} ${h.startTime}-${h.endTime}`).join(', '));
  console.log('Horario nuevo: ', tramos);
  console.log('Días cerrados: ', closed.join(', ') || 'ninguno');
  console.log(`Página: /c/${IAEVA_DEMO_SLUG}. Aviso por WhatsApp al número acabado en ${phone.slice(-2)}.`);
  console.log(`Servicio: de ${service.duration}+${service.bufferTime ?? 0} a 60+0 minutos`);
  console.log('Horario en la personalidad:', personality.match(/^HORARIO: .*$/m)?.[0]);
  if (cancel) console.log('Se cancela la cita del', cancel.startTime.toISOString());
  if (!APPLY) return console.log('Nada escrito. Repite con --apply.');

  await db.$transaction([
    db.shopAvailability.deleteMany({ where: { shopId: SHOP_ID } }),
    db.shopAvailability.createMany({ data: days.map((dayOfWeek) => ({ shopId: SHOP_ID, dayOfWeek, startTime: from, endTime: to })) }),
    db.availability.deleteMany({ where: { professionalId } }),
    db.availability.createMany({ data: days.map((dayOfWeek) => ({ professionalId, dayOfWeek, startTime: from, endTime: to })) }),
    // Identificador fijo por día: repetir el guion no duplica el cierre.
    ...closed.map((d) => {
      const block = {
        name: 'Festivo', type: 'BLOCK',
        startTime: zonedTimeToInstant(d, 0, 'Europe/Madrid'), endTime: zonedTimeToInstant(d, 24 * 60 - 1, 'Europe/Madrid'),
      };
      return db.timeBlock.upsert({
        where: { professionalId_externalId: { professionalId, externalId: `demo-cerrado-${d}` } },
        create: { ...block, professionalId, externalId: `demo-cerrado-${d}`, source: 'guided-demo' }, update: block,
      });
    }),
    db.shop.update({
      where: { id: SHOP_ID },
      data: {
        ownerNotificationPhone: phone, bookingSlug: IAEVA_DEMO_SLUG, bookingPageEnabled: true,
        bookingMinNoticeMinutes: 120, bookingHorizonDays: 30, bookingAccentColor: '#0369A1',
        chatbotPersonality: personality,
      },
    }),
    db.fAQ.updateMany({
      where: { shopId: SHOP_ID, question: HOURS_QUESTION },
      data: { answer: `Por WhatsApp te respondo yo a cualquier hora, todos los días. Las demos con Kelvin se reservan ${text}, de ${from} a ${to} (hora de España).` },
    }),
    db.fAQ.updateMany({
      where: { shopId: SHOP_ID, question: DEMO_QUESTION },
      data: { answer: 'Una videollamada de una hora con Kelvin, el fundador de IAEVA, en la que ves cómo quedaría con tus servicios. Reservas el horario aquí mismo y Kelvin te manda el enlace por este WhatsApp.' },
    }),
    db.service.update({
      where: { id: service.id },
      data: { duration: 60, bufferTime: 0, description: 'Videollamada de una hora con Kelvin, fundador de IAEVA, para ver cómo quedaría con los servicios de tu clínica. Gratis.' },
    }),
    ...(cancel ? [db.appointment.update({ where: { id: cancel.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } })] : []),
  ]);
  console.log('Hecho.');
}

main().then(() => process.exit(0), (e) => {
  console.error('ERR', String(e?.message).replace(/postgres\S+/g, '[db]').slice(0, 400));
  process.exit(1);
});
