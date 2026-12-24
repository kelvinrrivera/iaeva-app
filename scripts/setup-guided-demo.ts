/**
 * Prepara la agenda de la demo guiada en la clínica «IAEVA» (la del WhatsApp de ventas):
 * horario, página de reservas `demo-iaeva` y teléfono que recibe un WhatsApp por reserva.
 *
 * Uso (sin --apply solo enseña lo que cambiaría, no escribe nada):
 *   npx tsx --env-file=<env> scripts/setup-guided-demo.ts --phone=+33... \
 *     [--days=2,3,4,5] [--from=13:00] [--to=16:00] \
 *     [--closed=2026-12-25,2027-01-01] [--apply]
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

async function main() {
  if (!/^\+\d{8,15}$/.test(phone)) throw new Error('Falta --phone en formato internacional');
  if (!days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error('--days no válido');
  if (![from, to].every((h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h)) || from >= to) throw new Error('Horas no válidas');
  if (closed.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d)))) throw new Error('--closed no válido');

  const shop = await db.shop.findUnique({
    where: { id: SHOP_ID },
    select: { name: true, timezone: true, bookingSlug: true, professionals: { select: { id: true, name: true } }, hours: true },
  });
  if (!shop || shop.name !== 'IAEVA') throw new Error('No está la clínica IAEVA');
  if (shop.timezone !== 'Europe/Madrid') throw new Error(`Zona horaria inesperada: ${shop.timezone}`);
  if (shop.professionals.length !== 1) throw new Error('Se esperaba una sola persona en la agenda');
  const professionalId = shop.professionals[0].id;

  const tramos = days.map((d) => `${NAMES[d]} ${from}-${to}`).join(', ');
  console.log('Horario actual:', shop.hours.map((h) => `${NAMES[h.dayOfWeek]} ${h.startTime}-${h.endTime}`).join(', '));
  console.log('Horario nuevo: ', tramos);
  console.log('Días cerrados: ', closed.join(', ') || 'ninguno');
  console.log(`Página: /c/${IAEVA_DEMO_SLUG}. Aviso por WhatsApp al número acabado en ${phone.slice(-2)}.`);
  if (!APPLY) return console.log('Nada escrito. Repite con --apply.');

  const list = days.map((d) => NAMES[d]);
  const contiguous = days.every((d, i) => i === 0 || d === days[i - 1] + 1);
  const text = contiguous && list.length > 1 ? `de ${list[0]} a ${list.at(-1)}` : `los ${list.join(', ')}`;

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
      },
    }),
    db.fAQ.updateMany({
      where: { shopId: SHOP_ID, question: HOURS_QUESTION },
      data: { answer: `Por WhatsApp te respondo yo a cualquier hora, todos los días. Las demos con Kelvin se reservan ${text}, de ${from} a ${to} (hora de España).` },
    }),
  ]);
  console.log('Hecho.');
}

main().then(() => process.exit(0), (e) => {
  console.error('ERR', String(e?.message).replace(/postgres\S+/g, '[db]').slice(0, 400));
  process.exit(1);
});
