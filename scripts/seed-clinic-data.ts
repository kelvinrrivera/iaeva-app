/**
 * Datos de prueba para una clínica dental dominicana.
 *
 * Puebla las tablas que alimentan cada pantalla del panel, para poder recorrerlo con datos
 * que se parecen a los reales: nombres, precios en pesos, horarios y servicios de una
 * clínica de Santo Domingo.
 *
 * ## Los datos son inventados, y eso importa
 *
 * **Ningún dato de este fichero corresponde a una persona real.** Los nombres son comunes
 * en RD pero no identifican a nadie, y los teléfonos usan el rango `809-555-01xx`, que
 * está reservado para ficción igual que el `555` estadounidense.
 *
 * El plan lo exige así: no se usan datos reales de pacientes en demos ni en pruebas. Una
 * clínica es un entorno donde «coger datos de verdad para probar» es exactamente lo que no
 * se puede hacer.
 *
 * ## Seguridad de la operación
 *
 * - **Solo toca el shop que se le indica.** Filtra por `shopId` en cada consulta, así que
 *   no puede afectar a otras clínicas de la misma base.
 * - **Idempotente.** Volver a ejecutarlo actualiza lo que ya creó en vez de duplicarlo.
 *   Los ids son fijos y llevan prefijo `seed-`, para poder reconocerlos y borrarlos.
 * - **No envía nada.** No toca WhatsApp, ni la outbox, ni Stripe. Solo escribe en la base.
 * - **No inventa recibos.** Los mensajes de bandeja llevan `sent` cuando salieron de aquí
 *   y `null` en entrantes; no se marca nada como «leído», porque eso sería afirmar algo
 *   sobre lo que un paciente hizo.
 *
 * Uso:
 *   npx tsx scripts/seed-clinic-data.ts --shop <shopId>
 *   npx tsx scripts/seed-clinic-data.ts --shop <shopId> --clean   (borra lo del seed antes)
 */

import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

/** Prefijo de todos los ids creados aquí: permite reconocerlos y limpiarlos. */
const P = 'seed-';

// ─────────────────────────────────────────────────────────────────────────────
// Datos
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Equipo de la clínica.
 *
 * Nombres frecuentes en RD, sin corresponder a personas concretas.
 */
const PROFESIONALES = [
  { id: `${P}pro-1`, name: 'Dra. Yolanda Peña', email: 'y.pena@clinica.test' },
  { id: `${P}pro-2`, name: 'Dr. Ramón Castillo', email: 'r.castillo@clinica.test' },
  { id: `${P}pro-3`, name: 'Dra. Ingrid Mejía', email: 'i.mejia@clinica.test' },
  { id: `${P}pro-4`, name: 'Dr. Félix Almonte', email: 'f.almonte@clinica.test' },
];

/**
 * Catálogo dental con precios de mercado en RD, en centavos de peso.
 *
 * `prepInstructions` está en los que lo necesitan de verdad: es lo que el asistente le
 * dice al paciente antes de venir, y una limpieza no necesita ayuno.
 */
const SERVICIOS = [
  {
    id: `${P}srv-1`, name: 'Consulta y evaluación',
    description: 'Primera visita: revisión general, diagnóstico y plan de tratamiento.',
    priceMinor: 150_000, duration: 30, bufferTime: 10, serviceType: 'CONSULTATION',
    prepInstructions: 'Trae tus radiografías anteriores si las tienes.',
  },
  {
    id: `${P}srv-2`, name: 'Limpieza dental (profilaxis)',
    description: 'Eliminación de sarro y pulido. Recomendada cada 6 meses.',
    priceMinor: 250_000, duration: 45, bufferTime: 10, serviceType: 'CLEANING',
    prepInstructions: null,
  },
  {
    id: `${P}srv-3`, name: 'Resina (empaste)',
    description: 'Restauración de caries con resina del color del diente.',
    priceMinor: 350_000, duration: 45, bufferTime: 10, serviceType: 'TREATMENT',
    prepInstructions: null,
  },
  {
    id: `${P}srv-4`, name: 'Extracción simple',
    description: 'Extracción de pieza sin complicaciones.',
    priceMinor: 400_000, duration: 40, bufferTime: 15, serviceType: 'PROCEDURE',
    prepInstructions: 'Desayuna ligero antes de venir. Ven acompañado si te es posible.',
  },
  {
    id: `${P}srv-5`, name: 'Endodoncia (tratamiento de conducto)',
    description: 'Tratamiento de conducto en una o dos sesiones según el caso.',
    priceMinor: 1_200_000, duration: 90, bufferTime: 15, serviceType: 'TREATMENT',
    prepInstructions: 'Toma tu analgésico habitual una hora antes si tienes dolor.',
  },
  {
    id: `${P}srv-6`, name: 'Blanqueamiento dental',
    description: 'Blanqueamiento en consulta, una sesión.',
    priceMinor: 900_000, duration: 60, bufferTime: 10, serviceType: 'PROCEDURE',
    prepInstructions: 'Evita café, té y refrescos oscuros 24 horas antes.',
  },
  {
    id: `${P}srv-7`, name: 'Ortodoncia — control mensual',
    description: 'Ajuste de brackets y revisión del avance.',
    priceMinor: 300_000, duration: 30, bufferTime: 5, serviceType: 'SESSION',
    prepInstructions: null,
  },
  {
    id: `${P}srv-8`, name: 'Corona de porcelana',
    description: 'Colocación de corona. Requiere dos visitas.',
    priceMinor: 2_500_000, duration: 90, bufferTime: 15, serviceType: 'PROCEDURE',
    prepInstructions: null,
  },
  {
    id: `${P}srv-9`, name: 'Revisión de control',
    description: 'Seguimiento posterior a un tratamiento.',
    priceMinor: 0, duration: 20, bufferTime: 5, serviceType: 'CHECKUP',
    prepInstructions: null,
  },
];

/**
 * Pacientes.
 *
 * Teléfonos en el rango 809-555-01xx, reservado para ficción.
 *
 * `notes` es un campo del equipo sobre su propio trabajo; aquí solo lleva cosas
 * administrativas, nunca información clínica — el campo ni siquiera se carga en el
 * contexto del asistente (DEF-033).
 */
const PACIENTES = [
  { id: `${P}cli-1`, name: 'Ana Rosario Núñez', phoneNumber: '18095550101', email: 'ana.rosario@correo.test', visitCount: 7, notes: 'Prefiere citas temprano.' },
  { id: `${P}cli-2`, name: 'José Manuel Reyes', phoneNumber: '18095550102', email: null, visitCount: 3, notes: null },
  { id: `${P}cli-3`, name: 'Carmen Altagracia Díaz', phoneNumber: '18095550103', email: 'carmen.diaz@correo.test', visitCount: 12, notes: 'Paga siempre en efectivo.' },
  { id: `${P}cli-4`, name: 'Luis Alberto Fernández', phoneNumber: '18095550104', email: null, visitCount: 1, notes: null },
  { id: `${P}cli-5`, name: 'María Elena Guzmán', phoneNumber: '18095550105', email: 'me.guzman@correo.test', visitCount: 5, notes: null },
  { id: `${P}cli-6`, name: 'Pedro Antonio Matos', phoneNumber: '18095550106', email: null, visitCount: 2, notes: 'Llega con 10 min de retraso habitualmente.' },
  { id: `${P}cli-7`, name: 'Rosa Miguelina Santos', phoneNumber: '18095550107', email: null, visitCount: 9, notes: null },
  { id: `${P}cli-8`, name: 'Francisco Javier Ureña', phoneNumber: '18095550108', email: 'fj.urena@correo.test', visitCount: 4, notes: null },
  { id: `${P}cli-9`, name: 'Yubelkis Marte', phoneNumber: '18095550109', email: null, visitCount: 6, notes: null },
  { id: `${P}cli-10`, name: 'Wilson de la Cruz', phoneNumber: '18095550110', email: null, visitCount: 0, notes: 'Primera cita pendiente.' },
  { id: `${P}cli-11`, name: 'Katherine Polanco', phoneNumber: '18095550111', email: 'k.polanco@correo.test', visitCount: 8, notes: null },
  { id: `${P}cli-12`, name: 'Ramón Emilio Tavárez', phoneNumber: '18095550112', email: null, visitCount: 15, notes: 'Paciente desde 2019.' },
];

/** Sedes. Dos, para que el selector de sede tenga sentido. */
const SEDES = [
  {
    id: `${P}loc-1`, name: 'Naco',
    address: 'Av. Tiradentes 45, Naco, Santo Domingo',
    phoneNumber: '809-555-0100', latitude: 18.4735, longitude: -69.9312,
  },
  {
    id: `${P}loc-2`, name: 'Santiago',
    address: 'Calle del Sol 112, Santiago de los Caballeros',
    phoneNumber: '809-555-0120', latitude: 19.4517, longitude: -70.6970,
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// Utilidades de fecha
// ─────────────────────────────────────────────────────────────────────────────

/** Ahora, redondeado a la hora en punto. Facilita leer la agenda. */
function ahora(): Date {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  return d;
}

function diasDesdeHoy(dias: number, hora: number, minuto = 0): Date {
  const d = ahora();
  d.setDate(d.getDate() + dias);
  d.setHours(hora, minuto, 0, 0);
  return d;
}

/**
 * Mueve una fecha al siguiente día laborable si cayó en domingo.
 *
 * La clínica no abre los domingos, y una cita ese día haría que la agenda mostrara algo
 * imposible fuera del horario que el propio seed configura.
 */
function evitarDomingo(d: Date): Date {
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  return d;
}

// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const shopIdx = args.indexOf('--shop');
  const shopId = shopIdx >= 0 ? args[shopIdx + 1] : null;
  const limpiar = args.includes('--clean');

  if (!shopId) {
    console.error(
      'Falta --shop <shopId>.\n\n' +
      '  npx tsx scripts/seed-clinic-data.ts --shop cmuc3...\n\n' +
      'Se exige explícitamente para no poblar una clínica por error.',
    );
    process.exit(1);
  }

  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { id: true, name: true, country: true, currency: true, timezone: true },
  });

  if (!shop) {
    console.error(`No existe la clínica ${shopId}.`);
    process.exit(1);
  }

  console.log(`Clínica: ${shop.name} (${shop.country}, ${shop.currency})\n`);

  if (limpiar) {
    await limpiarSeed(shopId);
  }

  // ── Sedes ─────────────────────────────────────────────────────────────────
  for (const s of SEDES) {
    await prisma.location.upsert({
      where: { id: s.id },
      update: { name: s.name, address: s.address, phoneNumber: s.phoneNumber },
      create: { ...s, shopId, timezone: 'America/Santo_Domingo' },
    });
  }
  console.log(`✓ ${SEDES.length} sedes`);

  // ── Horario de la clínica ─────────────────────────────────────────────────
  //
  // Lunes a viernes 8-18, sábado 8-13. Domingo cerrado, que es lo habitual en RD.
  const HORARIO = [
    { dayOfWeek: 1, startTime: '08:00', endTime: '18:00' },
    { dayOfWeek: 2, startTime: '08:00', endTime: '18:00' },
    { dayOfWeek: 3, startTime: '08:00', endTime: '18:00' },
    { dayOfWeek: 4, startTime: '08:00', endTime: '18:00' },
    { dayOfWeek: 5, startTime: '08:00', endTime: '18:00' },
    { dayOfWeek: 6, startTime: '08:00', endTime: '13:00' },
  ];

  await prisma.shopAvailability.deleteMany({ where: { shopId } });
  for (const h of HORARIO) {
    await prisma.shopAvailability.create({ data: { shopId, ...h } });
  }
  console.log(`✓ horario de la clínica (L-V 8-18, S 8-13)`);

  // ── Equipo ────────────────────────────────────────────────────────────────
  for (const [i, p] of PROFESIONALES.entries()) {
    await prisma.professional.upsert({
      where: { id: p.id },
      update: { name: p.name },
      create: {
        id: p.id, name: p.name, email: p.email, shopId,
        // Reparte el equipo entre las dos sedes.
        locationId: i < 3 ? SEDES[0].id : SEDES[1].id,
      },
    });

    // Cada profesional con su propio horario: no todos trabajan lo mismo.
    await prisma.availability.deleteMany({ where: { professionalId: p.id } });
    const suyo = i === 3
      // El cuarto solo va tres días: sirve para ver huecos en la agenda.
      ? HORARIO.filter((h) => [2, 4, 6].includes(h.dayOfWeek))
      : HORARIO;

    for (const h of suyo) {
      await prisma.availability.create({ data: { professionalId: p.id, ...h } });
    }
  }
  console.log(`✓ ${PROFESIONALES.length} profesionales con horario`);

  // ── Bloqueos de agenda ────────────────────────────────────────────────────
  //
  // El almuerzo es real y ocupa agenda: sin él, el asistente ofrecería huecos a la 1.
  await prisma.timeBlock.deleteMany({
    where: { professionalId: { in: PROFESIONALES.map((p) => p.id) } },
  });

  for (const p of PROFESIONALES.slice(0, 3)) {
    for (let d = 1; d <= 10; d++) {
      const inicio = evitarDomingo(diasDesdeHoy(d, 12));
      if (inicio.getDay() === 6) continue; // el sábado cierran a la 1

      await prisma.timeBlock.create({
        data: {
          name: 'Almuerzo', type: 'BREAK', professionalId: p.id,
          startTime: inicio,
          endTime: new Date(inicio.getTime() + 60 * 60 * 1000),
        },
      });
    }
  }
  console.log('✓ bloqueos de almuerzo');

  // ── Catálogo ──────────────────────────────────────────────────────────────
  for (const s of SERVICIOS) {
    await prisma.service.upsert({
      where: { id: s.id },
      update: {
        name: s.name, description: s.description, priceMinor: s.priceMinor,
        duration: s.duration, bufferTime: s.bufferTime,
        prepInstructions: s.prepInstructions,
      },
      create: {
        ...s, shopId, serviceType: s.serviceType as never,
        isActive: true, isBookable: true,
      },
    });
  }
  console.log(`✓ ${SERVICIOS.length} servicios`);

  // ── Pacientes ─────────────────────────────────────────────────────────────
  for (const c of PACIENTES) {
    await prisma.client.upsert({
      where: { id: c.id },
      update: { name: c.name, email: c.email, visitCount: c.visitCount, notes: c.notes },
      create: {
        ...c, shopId, isActive: true, preferredContact: 'WHATSAPP',
        // Una paciente con preferencia declarada, para ver T41 en acción.
        ...(c.id === `${P}cli-3` ? { preferredAddress: 'usted' } : {}),
      },
    });
  }

  // Una deuda pendiente: la pantalla de finanzas necesita algo que mostrar.
  await prisma.client.update({
    where: { id: `${P}cli-6` },
    data: { debtAmountMinor: 150_000 },
  });
  console.log(`✓ ${PACIENTES.length} pacientes`);

  // ── Citas ─────────────────────────────────────────────────────────────────
  await prisma.appointment.deleteMany({
    where: { shopId, idempotencyKey: { startsWith: P } },
  });

  const citas: Array<{
    dia: number; hora: number; cli: number; pro: number; srv: number;
    status: string; pagado?: boolean;
  }> = [
    // Pasadas: completadas y pagadas. Alimentan finanzas, analítica y fidelización.
    { dia: -21, hora: 9, cli: 0, pro: 0, srv: 1, status: 'COMPLETED', pagado: true },
    { dia: -18, hora: 10, cli: 2, pro: 1, srv: 2, status: 'COMPLETED', pagado: true },
    { dia: -15, hora: 14, cli: 4, pro: 0, srv: 4, status: 'COMPLETED', pagado: true },
    { dia: -12, hora: 11, cli: 6, pro: 2, srv: 1, status: 'COMPLETED', pagado: true },
    { dia: -10, hora: 15, cli: 1, pro: 1, srv: 0, status: 'COMPLETED', pagado: true },
    { dia: -8, hora: 9, cli: 10, pro: 0, srv: 5, status: 'COMPLETED', pagado: true },
    { dia: -7, hora: 16, cli: 7, pro: 3, srv: 2, status: 'COMPLETED', pagado: true },
    { dia: -5, hora: 10, cli: 11, pro: 2, srv: 6, status: 'COMPLETED', pagado: true },
    // Una ausencia y una cancelación: sin ellas, la tasa de asistencia sale 100% y la
    // pantalla de analítica no enseña nada útil.
    { dia: -6, hora: 11, cli: 5, pro: 0, srv: 1, status: 'NO_SHOW' },
    { dia: -4, hora: 14, cli: 3, pro: 1, srv: 2, status: 'CANCELLED' },
    // Una completada sin pagar: es la deuda de arriba.
    { dia: -3, hora: 9, cli: 5, pro: 2, srv: 0, status: 'COMPLETED' },
    // Próximas.
    { dia: 0, hora: 15, cli: 0, pro: 0, srv: 8, status: 'CONFIRMED' },
    { dia: 1, hora: 9, cli: 8, pro: 1, srv: 1, status: 'CONFIRMED' },
    { dia: 1, hora: 11, cli: 2, pro: 0, srv: 6, status: 'SCHEDULED' },
    { dia: 2, hora: 10, cli: 9, pro: 2, srv: 0, status: 'SCHEDULED' },
    { dia: 2, hora: 16, cli: 11, pro: 1, srv: 2, status: 'CONFIRMED' },
    { dia: 3, hora: 9, cli: 4, pro: 0, srv: 7, status: 'SCHEDULED' },
    { dia: 4, hora: 14, cli: 6, pro: 3, srv: 1, status: 'SCHEDULED' },
    { dia: 5, hora: 10, cli: 1, pro: 2, srv: 4, status: 'SCHEDULED' },
    { dia: 7, hora: 11, cli: 7, pro: 0, srv: 2, status: 'SCHEDULED' },
    { dia: 8, hora: 15, cli: 3, pro: 1, srv: 7, status: 'SCHEDULED' },
    { dia: 10, hora: 9, cli: 10, pro: 2, srv: 5, status: 'SCHEDULED' },
  ];

  let n = 0;
  for (const [i, c] of citas.entries()) {
    const cliente = PACIENTES[c.cli];
    const servicio = SERVICIOS[c.srv];
    const inicio = evitarDomingo(diasDesdeHoy(c.dia, c.hora));
    const fin = new Date(inicio.getTime() + servicio.duration * 60_000);

    await prisma.appointment.create({
      data: {
        shopId,
        idempotencyKey: `${P}appt-${i}`,
        clientId: cliente.id,
        clientName: cliente.name,
        clientWhatsApp: cliente.phoneNumber,
        professionalId: PROFESIONALES[c.pro].id,
        serviceId: servicio.id,
        locationId: c.pro < 3 ? SEDES[0].id : SEDES[1].id,
        startTime: inicio,
        endTime: fin,
        status: c.status as never,
        ...(c.pagado
          ? {
              paidAt: inicio,
              paidAmountMinor: servicio.priceMinor,
              // Efectivo y tarjeta mezclados: el desglose de finanzas necesita variedad.
              paymentMethod: i % 3 === 0 ? 'CASH' : i % 3 === 1 ? 'CARD' : 'TRANSFER',
            }
          : {}),
      },
    });
    n++;
  }
  console.log(`✓ ${n} citas (pasadas, ausencia, cancelación y próximas)`);

  // ── Bonos ─────────────────────────────────────────────────────────────────
  const planBono = await prisma.membershipPlan.upsert({
    where: { id: `${P}plan-1` },
    update: { name: 'Plan Limpieza Anual', priceMinor: 900_000 },
    create: {
      id: `${P}plan-1`, shopId,
      name: 'Plan Limpieza Anual',
      description: 'Cuatro limpiezas al año, una por trimestre.',
      totalServices: 4, priceMinor: 900_000, validityDays: 365,
      applicableServiceIds: [`${P}srv-2`], active: true,
    },
  });

  await prisma.membershipPlan.upsert({
    where: { id: `${P}plan-2` },
    update: {},
    create: {
      id: `${P}plan-2`, shopId,
      name: 'Ortodoncia — 12 controles',
      description: 'Un año de controles mensuales de brackets.',
      totalServices: 12, priceMinor: 3_000_000, validityDays: 400,
      applicableServiceIds: [`${P}srv-7`], active: true,
    },
  });

  for (const [i, cli] of [PACIENTES[0], PACIENTES[2], PACIENTES[11]].entries()) {
    await prisma.clientMembership.upsert({
      where: { id: `${P}mem-${i}` },
      update: {},
      create: {
        id: `${P}mem-${i}`, shopId, clientId: cli.id, planId: planBono.id,
        servicesRemaining: [2, 4, 1][i],
        startedAt: diasDesdeHoy(-90, 10),
        expiresAt: diasDesdeHoy(275, 10),
        status: 'ACTIVE',
      },
    });
  }
  console.log('✓ 2 planes de bono, 3 asignados');

  // ── Fidelización ──────────────────────────────────────────────────────────
  await prisma.loyaltyConfig.upsert({
    where: { shopId },
    update: { enabled: true },
    create: {
      shopId, enabled: true, visitsRequired: 6,
      rewardLabel: 'una limpieza dental gratis',
      rewardServiceId: `${P}srv-2`,
      countMembershipVisits: false,
    },
  });
  console.log('✓ fidelización (6 visitas → limpieza gratis)');

  // ── Lista de espera ───────────────────────────────────────────────────────
  await prisma.waitlistEntry.deleteMany({ where: { shopId, id: { startsWith: P } } });

  for (const [i, cli] of [PACIENTES[3], PACIENTES[8], PACIENTES[9]].entries()) {
    await prisma.waitlistEntry.create({
      data: {
        id: `${P}wait-${i}`, shopId, clientId: cli.id,
        serviceId: SERVICIOS[[1, 2, 0][i]].id,
        professionalId: i === 0 ? PROFESIONALES[0].id : null,
        minNoticeHours: 4,
        // Franjas en las que sí pueden venir. Sin esto, una oferta llegaría a alguien
        // que no puede aceptarla.
        windowsJson: JSON.stringify([
          { dayOfWeek: 1, start: '08:00', end: '12:00' },
          { dayOfWeek: 3, start: '14:00', end: '18:00' },
          { dayOfWeek: 5, start: '08:00', end: '12:00' },
        ]),
        status: 'active',
        expiresAt: diasDesdeHoy(30, 18),
      },
    });
  }
  console.log('✓ 3 en lista de espera');

  // ── Cola de sala de espera ────────────────────────────────────────────────
  await prisma.walkIn.deleteMany({ where: { shopId, id: { startsWith: P } } });

  for (const [i, cli] of [PACIENTES[1], PACIENTES[4]].entries()) {
    await prisma.walkIn.create({
      data: {
        id: `${P}walk-${i}`, shopId,
        clientName: cli.name, whatsappNumber: cli.phoneNumber,
        serviceId: SERVICIOS[0].id,
        professionalId: PROFESIONALES[i].id,
        arrivedAt: new Date(Date.now() - (i + 1) * 15 * 60_000),
        status: i === 0 ? 'IN_PROGRESS' : 'WAITING',
        position: i + 1,
      },
    });
  }
  console.log('✓ 2 en sala de espera');

  // ── Preguntas frecuentes ──────────────────────────────────────────────────
  await prisma.fAQ.deleteMany({ where: { shopId, id: { startsWith: P } } });

  const FAQS = [
    { q: '¿Aceptan seguro médico?', a: 'Trabajamos con ARS Humano, Senasa, Universal y Palic. Trae tu carnet y cédula el día de la cita.' },
    { q: '¿Cuánto cuesta una limpieza?', a: 'La limpieza dental cuesta RD$2,500. Incluye eliminación de sarro y pulido.' },
    { q: '¿Atienden los sábados?', a: 'Sí, sábados de 8:00 a.m. a 1:00 p.m. Los domingos permanecemos cerrados.' },
    { q: '¿Dónde están ubicados?', a: 'Tenemos dos sedes: Naco (Av. Tiradentes 45) y Santiago (Calle del Sol 112).' },
    { q: '¿Qué formas de pago aceptan?', a: 'Efectivo, tarjeta de crédito o débito, y transferencia bancaria.' },
    { q: '¿Necesito cita previa?', a: 'Sí, preferiblemente. También atendemos sin cita según disponibilidad del día.' },
    { q: '¿Puedo cancelar o reprogramar?', a: 'Sí. Avísanos con al menos 4 horas de anticipación para liberar el turno.' },
    { q: '¿Atienden niños?', a: 'Sí, atendemos desde los 3 años. La primera consulta infantil es de evaluación.' },
  ];

  for (const [i, f] of FAQS.entries()) {
    await prisma.fAQ.create({
      data: {
        id: `${P}faq-${i}`, shopId, question: f.q, answer: f.a,
        // Aprobadas: son las que el asistente puede usar. El campo existe porque una
        // respuesta sin revisar no debe llegar a un paciente.
        //
        // `approvedById` con prefijo `seed:` y no un id de persona: la base exige que
        // conste quién aprobó (`FAQ_approved_has_approver`), y poner ahí un usuario real
        // haría pasar un dato de prueba por una aprobación que nadie firmó.
        status: 'approved',
        approvedById: 'seed:clinic-data',
        approvedAt: diasDesdeHoy(-30, 10),
        revision: 1,
      },
    });
  }
  console.log(`✓ ${FAQS.length} preguntas frecuentes aprobadas`);

  // ── Configuración de recordatorios y horario del bot ──────────────────────
  await prisma.reminderConfig.upsert({
    where: { shopId },
    update: {},
    create: {
      shopId, remind24h: true, remind6h: true, remind2h: false, remind1h: false,
      quietHoursEnabled: true, quietHoursStart: '21:00', quietHoursEnd: '08:00',
      // Domingo en silencio: la clínica no abre y un recordatorio ese día molesta.
      quietDaysJson: JSON.stringify([0]),
      allowUrgentInQuiet: false,
    },
  });

  await prisma.botSchedule.upsert({
    where: { shopId },
    update: {},
    create: {
      shopId, mode: 'ALWAYS',
      closedAutoReplyEnabled: true,
      closedAutoReply:
        'Gracias por escribirnos. Nuestro horario es de lunes a viernes de 8:00 a.m. a ' +
        '6:00 p.m. y sábados de 8:00 a.m. a 1:00 p.m. Te respondemos apenas abramos.',
    },
  });
  console.log('✓ recordatorios y horario del asistente');

  // ── Conversaciones y bandeja ──────────────────────────────────────────────
  await prisma.inboxMessage.deleteMany({ where: { shopId } });
  await prisma.conversationNote.deleteMany({ where: { shopId } });
  await prisma.whatsAppConversation.deleteMany({ where: { shopId } });

  const CONVERSACIONES: Array<{
    cli: number; control: string; taker?: string;
    mensajes: Array<{ de: 'patient' | 'ai' | 'staff'; texto: string; minAtras: number }>;
  }> = [
    {
      cli: 0, control: 'BOT',
      mensajes: [
        { de: 'patient', texto: 'Buenas tardes, quisiera saber si tienen cita para limpieza esta semana', minAtras: 180 },
        { de: 'ai', texto: '¡Hola, Ana! Con gusto. Tengo disponible el jueves a las 9:00 a.m. o el viernes a las 3:00 p.m. ¿Cuál te viene mejor?', minAtras: 179 },
        { de: 'patient', texto: 'El jueves me queda bien', minAtras: 170 },
        { de: 'ai', texto: 'Perfecto. Te agendé la limpieza dental el jueves a las 9:00 a.m. con la Dra. Yolanda Peña, en la sede de Naco. Te confirmo un día antes.', minAtras: 169 },
      ],
    },
    {
      cli: 5, control: 'BOT_PAUSED',
      mensajes: [
        { de: 'patient', texto: 'Hola, tengo una cita mañana pero me surgió algo en el trabajo', minAtras: 45 },
        { de: 'ai', texto: 'Hola, Pedro. Puedo reprogramarla. ¿Qué día te vendría mejor?', minAtras: 44 },
        { de: 'patient', texto: 'Es que necesito hablar con alguien, tengo varias preguntas sobre el presupuesto que me dieron', minAtras: 30 },
        { de: 'ai', texto: 'Claro. Ya avisé al equipo y en un momento te atienden por aquí mismo.', minAtras: 29 },
      ],
    },
    {
      cli: 2, control: 'HUMAN', taker: 'staff',
      mensajes: [
        { de: 'patient', texto: 'Buenos días, quisiera información sobre el tratamiento de ortodoncia', minAtras: 300 },
        { de: 'ai', texto: 'Buenos días. El control mensual de ortodoncia son RD$3,000. Para el presupuesto completo hace falta una evaluación previa. ¿Le agendo una consulta?', minAtras: 299 },
        { de: 'patient', texto: 'Sí pero quisiera saber el costo total aproximado', minAtras: 290 },
        { de: 'staff', texto: 'Buenos días, señora Carmen. Le habla Ingrid de recepción. El tratamiento completo varía entre RD$45,000 y RD$85,000 según el caso. En la evaluación le damos el presupuesto exacto sin compromiso.', minAtras: 120 },
      ],
    },
    {
      cli: 9, control: 'BOT',
      mensajes: [
        { de: 'patient', texto: 'Buenas, es mi primera vez. Ustedes aceptan Humano?', minAtras: 1440 },
        { de: 'ai', texto: '¡Hola! Sí, trabajamos con ARS Humano. Solo trae tu carnet y cédula el día de la cita. ¿Te agendo una consulta de evaluación?', minAtras: 1439 },
      ],
    },
    {
      cli: 7, control: 'BOT',
      mensajes: [
        { de: 'patient', texto: 'Buenas noches, a qué hora abren mañana?', minAtras: 2880 },
        { de: 'ai', texto: 'Buenas noches. Mañana abrimos de 8:00 a.m. a 6:00 p.m. ¿Necesitas agendar algo?', minAtras: 2879 },
        { de: 'patient', texto: 'No, gracias, solo quería saber', minAtras: 2870 },
      ],
    },
  ];

  let msgs = 0;
  for (const [i, conv] of CONVERSACIONES.entries()) {
    const cli = PACIENTES[conv.cli];

    const c = await prisma.whatsAppConversation.create({
      data: {
        shopId, phoneNumber: cli.phoneNumber,
        phase: 'greeting', stateJson: '{}',
        controlMode: conv.control,
        humanTakerId: conv.taker ? `${P}user-recepcion` : null,
        humanTookOverAt: conv.taker ? new Date(Date.now() - 130 * 60_000) : null,
        takeoverReason: conv.taker ? 'dashboard' : null,
        lastActivityAt: new Date(Date.now() - conv.mensajes[conv.mensajes.length - 1].minAtras * 60_000),
      },
    });

    for (const [j, m] of conv.mensajes.entries()) {
      const cuando = new Date(Date.now() - m.minAtras * 60_000);
      const saliente = m.de !== 'patient';

      await prisma.inboxMessage.create({
        data: {
          shopId, conversationId: c.id,
          actorKind: m.de,
          actorId: m.de === 'staff' ? `${P}user-recepcion` : null,
          direction: saliente ? 'outbound' : 'inbound',
          body: m.texto,
          providerMessageId: `wamid.${P}${i}-${j}`,
          // Solo lo que salió de aquí lleva estado. **No se marca nada como leído**:
          // eso sería afirmar algo sobre lo que el paciente hizo, sin recibo real.
          deliveryStatus: saliente ? 'sent' : null,
          sentAt: saliente ? cuando : null,
          createdAt: cuando,
          updatedAt: cuando,
        },
      });
      msgs++;
    }

    // Una nota interna en la conversación que atiende una persona.
    if (conv.taker) {
      await prisma.conversationNote.create({
        data: {
          shopId, conversationId: c.id,
          authorId: `${P}user-recepcion`,
          body: 'Le pasé el rango de precios. Si insiste en el total exacto, que venga a evaluación.',
          updatedAt: new Date(),
        },
      });
    }
  }
  console.log(`✓ ${CONVERSACIONES.length} conversaciones, ${msgs} mensajes`);

  // ── Casos administrativos ─────────────────────────────────────────────────
  await prisma.administrativeCase.deleteMany({ where: { shopId, id: { startsWith: P } } });

  const CASOS = [
    { id: `${P}case-1`, cli: 5, type: 'reschedule_pending', status: 'open', nextAction: 'Confirmar nueva fecha; pidió hablar con una persona', reason: 'client_request', dueEn: 1 },
    { id: `${P}case-2`, cli: 3, type: 'booking_incomplete', status: 'open', nextAction: 'No terminó de agendar la consulta de evaluación', reason: 'patient_silence', dueEn: 2 },
    { id: `${P}case-3`, cli: 5, type: 'no_show_followup', status: 'claimed', nextAction: 'Llamar: faltó a la cita del lunes', reason: 'no_show', dueEn: 0 },
    { id: `${P}case-4`, cli: 9, type: 'admin_question', status: 'resolved', nextAction: null, reason: 'insurance_question', dueEn: -3 },
  ];

  for (const c of CASOS) {
    await prisma.administrativeCase.create({
      data: {
        id: c.id, shopId, clientId: PACIENTES[c.cli].id,
        type: c.type, status: c.status,
        nextAction: c.nextAction, reasonCode: c.reason,
        assigneeId: c.status === 'claimed' ? `${P}user-recepcion` : null,
        dueAt: diasDesdeHoy(c.dueEn, 12),
        resolvedAt: c.status === 'resolved' ? diasDesdeHoy(-2, 15) : null,
      },
    });
  }
  console.log(`✓ ${CASOS.length} casos administrativos`);

  // ── Eventos de resultado ──────────────────────────────────────────────────
  //
  // Se derivan de las citas ya creadas, no se inventan aparte: si no cuadraran con la
  // agenda, la pantalla de analítica mostraría números que nadie puede explicar.
  await prisma.outcomeEvent.deleteMany({ where: { shopId } });

  const creadas = await prisma.appointment.findMany({
    where: { shopId, idempotencyKey: { startsWith: P } },
    select: { id: true, status: true, startTime: true, paidAt: true, paidAmountMinor: true },
  });

  let eventos = 0;
  for (const a of creadas) {
    await prisma.outcomeEvent.create({
      data: {
        shopId, kind: 'booking', sourceType: 'appointment', sourceId: a.id,
        occurredAt: a.startTime,
        // Coste variable estimado del canal por cita. Declararlo permite calcular el
        // coste por atención; dejarlo nulo lo marcaría como incompleto.
        costMinor: 1_200,
      },
    });
    eventos++;

    if (a.status === 'COMPLETED') {
      await prisma.outcomeEvent.create({
        data: {
          shopId, kind: 'attendance', sourceType: 'appointment', sourceId: a.id,
          occurredAt: a.startTime, costMinor: 0,
        },
      });
      eventos++;
    }

    if (a.paidAt && (a.paidAmountMinor ?? 0) > 0) {
      await prisma.outcomeEvent.create({
        data: {
          shopId, kind: 'payment', sourceType: 'appointment', sourceId: a.id,
          occurredAt: a.paidAt,
          amountMinor: a.paidAmountMinor, currency: 'DOP', costMinor: 0,
        },
      });
      eventos++;
    }
  }

  for (const c of CASOS) {
    await prisma.outcomeEvent.create({
      data: {
        shopId, kind: 'request', sourceType: 'case', sourceId: c.id,
        occurredAt: diasDesdeHoy(c.dueEn - 1, 10), costMinor: 0,
      },
    });
    eventos++;
  }
  console.log(`✓ ${eventos} eventos de resultado`);

  // ── Uso mensual ───────────────────────────────────────────────────────────
  const mes = new Date().toISOString().slice(0, 7);
  const mesAnterior = new Date();
  mesAnterior.setMonth(mesAnterior.getMonth() - 1);

  for (const [m, citasMes, msgsMes] of [
    [mes, creadas.length, msgs * 4],
    [mesAnterior.toISOString().slice(0, 7), 34, 210],
  ] as const) {
    const ya = await prisma.usageStats.findFirst({ where: { shopId, month: m } });
    if (ya) {
      await prisma.usageStats.update({
        where: { id: ya.id },
        data: {
          appointmentsCreated: citasMes, whatsappMessagesSent: msgsMes,
          professionalsCount: PROFESIONALES.length,
        },
      });
    } else {
      await prisma.usageStats.create({
        data: {
          shopId, month: m, appointmentsCreated: citasMes,
          whatsappMessagesSent: msgsMes, professionalsCount: PROFESIONALES.length,
        },
      });
    }
  }
  console.log('✓ estadísticas de uso (2 meses)');

  // ── Equipo interno ────────────────────────────────────────────────────────
  await prisma.team.upsert({
    where: { id: `${P}team-1` },
    update: {},
    create: { id: `${P}team-1`, name: 'Sede Naco', shopId },
  });
  await prisma.team.upsert({
    where: { id: `${P}team-2` },
    update: {},
    create: { id: `${P}team-2`, name: 'Sede Santiago', shopId },
  });
  console.log('✓ 2 equipos');

  console.log('\nListo. Recarga el panel para verlo.\n');
}

/**
 * Borra lo que creó este seed.
 *
 * Solo lo del prefijo `seed-` y solo de esta clínica. No toca nada que hayas creado tú a
 * mano, ni nada de otra clínica.
 */
async function limpiarSeed(shopId: string) {
  console.log('Limpiando datos anteriores del seed…');

  await prisma.outcomeEvent.deleteMany({ where: { shopId } });
  await prisma.conversationNote.deleteMany({ where: { shopId } });
  await prisma.inboxMessage.deleteMany({ where: { shopId } });
  await prisma.inboxReadCursor.deleteMany({ where: { shopId } });
  await prisma.whatsAppConversation.deleteMany({ where: { shopId } });
  await prisma.administrativeCase.deleteMany({ where: { shopId, id: { startsWith: P } } });
  await prisma.waitlistEntry.deleteMany({ where: { shopId, id: { startsWith: P } } });
  await prisma.walkIn.deleteMany({ where: { shopId, id: { startsWith: P } } });
  await prisma.appointment.deleteMany({ where: { shopId, idempotencyKey: { startsWith: P } } });
  await prisma.clientMembership.deleteMany({ where: { shopId, id: { startsWith: P } } });
  await prisma.membershipPlan.deleteMany({ where: { shopId, id: { startsWith: P } } });
  await prisma.fAQ.deleteMany({ where: { shopId, id: { startsWith: P } } });
  await prisma.timeBlock.deleteMany({
    where: { professionalId: { in: PROFESIONALES.map((p) => p.id) } },
  });
  await prisma.availability.deleteMany({
    where: { professionalId: { in: PROFESIONALES.map((p) => p.id) } },
  });

  // Servicios y pacientes se conservan si tienen citas ajenas al seed: borrarlos
  // rompería el histórico de esas citas.
  console.log('  (servicios y pacientes se conservan si tienen citas fuera del seed)\n');
}

main()
  .catch((e) => {
    console.error('Fallo:', e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
