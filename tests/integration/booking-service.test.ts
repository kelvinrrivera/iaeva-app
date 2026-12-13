/**
 * Servicio único de reservas (T10–T12, raíz de DEF-001).
 *
 * 01-ESPECIFICACION §4 exige una «regla única de reservas»: `createBooking(context, command)`
 * como única autoridad para crear citas, que «recalcula duración, precio y horario; el
 * cliente no decide estos valores».
 *
 * Hoy hay cuatro puntos que insertan en `Appointment`, cada uno con reglas distintas:
 *
 *   - `app/api/appointments/route.ts`                 → NO comprueba solapes
 *   - la antigua ruta `create-optimized` (eliminada) → comprueba solapes (con carrera)
 *   - `lib/whatsapp/agent/tools.ts`                    → comprueba solapes (con carrera)
 *   - `lib/integrations/google-calendar.ts`            → sincronización entrante
 *
 * Este fichero fija el contrato del servicio antes de migrar a los llamadores, para que la
 * migración se apoye en pruebas y no en confianza.
 *
 * Lo esencial que se verifica:
 *  - el precio y la duración salen del catálogo, NO del cliente;
 *  - el alcance de tenant se impone (no se puede reservar con recursos de otro shop);
 *  - el solape devuelve `SLOT_TAKEN` como resultado, no una excepción;
 *  - la idempotencia evita duplicados por reintento.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';
import { createBooking } from '@/lib/booking/service';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let proA: string;
let proB: string;
let svcA: string;
let svcB: string;

const START = new Date('2026-12-01T09:00:00.000Z');

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({ data: { timezone: 'UTC', name: 'Clínica A' } })).id;
  shopB = (await prisma.shop.create({ data: { timezone: 'UTC', name: 'Clínica B' } })).id;

  proA = (await prisma.professional.create({ data: { shopId: shopA, name: 'Dra. A' } })).id;
  proB = (await prisma.professional.create({ data: { shopId: shopB, name: 'Dr. B' } })).id;

  // 45 minutos y 60.50 de precio: el servicio debe usar estos valores, no los del cliente.
  svcA = (
    await prisma.service.create({
      data: { shopId: shopA, name: 'Limpieza', priceMinor: 6050, duration: 45, serviceType: 'CLEANING' },
    })
  ).id;
  svcB = (
    await prisma.service.create({
      data: { shopId: shopB, name: 'Consulta B', priceMinor: 3000, duration: 30, serviceType: 'CONSULTATION' },
    })
  ).id;

  // Horario de apertura para ambas sedes.
  //
  // Es imprescindible: desde T11, `createBooking` rechaza toda reserva fuera del horario
  // laboral, y una sede SIN `ShopAvailability` se considera cerrada (falla cerrado). Sin
  // estas filas, estas pruebas comprobarían el rechazo por horario en lugar de lo que
  // pretenden comprobar.
  //
  // START es 2026-12-01, un MARTES (dayOfWeek = 2).
  for (const id of [shopA, shopB]) {
    await prisma.shopAvailability.create({
      data: { shopId: id, dayOfWeek: 2, startTime: '08:00', endTime: '20:00' },
    });
  }
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.appointment.deleteMany({});
});

const baseCommand = () => ({
  professionalId: proA,
  serviceId: svcA,
  clientName: 'Paciente Sintético',
  clientPhone: '+18095550001',
  startTime: START,
});

describe('createBooking — el servidor decide duración y precio', () => {
  it('calcula endTime con la duración del catálogo, ignorando lo que envíe el cliente', async () => {
    const result = await createBooking(prisma, { shopId: shopA }, {
      ...baseCommand(),
      // Un cliente malicioso intenta imponer una cita de 5 minutos.
      endTime: new Date('2026-12-01T09:05:00.000Z'),
    } as never);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const appt = await prisma.appointment.findUniqueOrThrow({ where: { id: result.appointmentId } });
    // 45 minutos del catálogo, no los 5 pedidos.
    expect(appt.endTime.toISOString()).toBe('2026-12-01T09:45:00.000Z');
  });

  it('toma el precio del catálogo, no del comando', async () => {
    // Un precio en el comando no debe llegar a la cita: lo decide el catálogo del
    // servidor. Enviar 100 (RD$1) sobre un servicio de RD$60,50 sería la forma evidente
    // de pagar menos de lo que cuesta.
    const result = await createBooking(prisma, { shopId: shopA }, {
      ...baseCommand(),
      priceMinor: 100,
    } as never);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const appt = await prisma.appointment.findUniqueOrThrow({
      where: { id: result.appointmentId },
      include: { service: true },
    });
    // 6050 unidades menores = RD$60,50 (DEF-002).
    expect(appt.service.priceMinor).toBe(6050);
  });
});

describe('createBooking — alcance de tenant', () => {
  it('rechaza un profesional de otro shop', async () => {
    const result = await createBooking(prisma, { shopId: shopA }, {
      ...baseCommand(),
      professionalId: proB,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('FORBIDDEN');
    expect(await prisma.appointment.count()).toBe(0);
  });

  it('rechaza un servicio de otro shop', async () => {
    const result = await createBooking(prisma, { shopId: shopA }, {
      ...baseCommand(),
      serviceId: svcB,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('FORBIDDEN');
    expect(await prisma.appointment.count()).toBe(0);
  });
});

describe('createBooking — conflicto de hueco', () => {
  it('devuelve SLOT_TAKEN en vez de lanzar, cuando el hueco está ocupado', async () => {
    const first = await createBooking(prisma, { shopId: shopA }, baseCommand());
    expect(first.ok).toBe(true);

    const second = await createBooking(prisma, { shopId: shopA }, {
      ...baseCommand(),
      clientPhone: '+18095550002',
    });

    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe('SLOT_TAKEN');
    expect(await prisma.appointment.count()).toBe(1);
  });

  it('50 reservas concurrentes del mismo hueco dejan exactamente una (BOOK-01)', async () => {
    // `allSettled` y no `all`: con 50 peticiones sobre un pool de 10 conexiones, alguna
    // puede fallar por contención —timeout de conexión— y `createBooking` relanza esos
    // errores a propósito, para no disfrazar un incidente de infraestructura como un
    // rechazo de negocio. Con `all`, ese rechazo tumbaba el test sin que la garantía real
    // se hubiera roto, y de forma intermitente: el peor tipo de test.
    const settled = await Promise.allSettled(
      Array.from({ length: 50 }, (_, i) =>
        createBooking(prisma, { shopId: shopA }, {
          ...baseCommand(),
          clientPhone: `+1809555${String(i).padStart(4, '0')}`,
        }),
      ),
    );

    const results = settled
      .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof createBooking>>> =>
        r.status === 'fulfilled')
      .map((r) => r.value);

    const ok = results.filter((r) => r.ok).length;
    const taken = results.filter((r) => !r.ok && r.code === 'SLOT_TAKEN').length;
    const infra = settled.length - results.length;

    // La afirmación que importa no se relaja: **exactamente una** reserva gana. Es lo que
    // impide que dos pacientes se presenten a la misma hora.
    expect(ok).toBe(1);

    // Y ninguna de las demás se cuela: toda petición que obtuvo respuesta fue rechazada
    // por solape. `infra` recoge las que ni llegaron a ejecutarse.
    expect(taken).toBe(results.length - 1);
    expect(ok + taken + infra).toBe(50);
    expect(await prisma.appointment.count()).toBe(1);
  });

  it('permite una cita contigua, porque el intervalo es semiabierto', async () => {
    const first = await createBooking(prisma, { shopId: shopA }, baseCommand());
    expect(first.ok).toBe(true);

    const next = await createBooking(prisma, { shopId: shopA }, {
      ...baseCommand(),
      clientPhone: '+18095550003',
      startTime: new Date('2026-12-01T09:45:00.000Z'),
    });

    expect(next.ok).toBe(true);
    expect(await prisma.appointment.count()).toBe(2);
  });
});

describe('createBooking — idempotencia', () => {
  it('el mismo idempotencyKey no crea una segunda cita', async () => {
    const cmd = { ...baseCommand(), idempotencyKey: 'clave-fija-1' };

    const first = await createBooking(prisma, { shopId: shopA }, cmd);
    const second = await createBooking(prisma, { shopId: shopA }, cmd);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    // Devuelve la MISMA cita, no una nueva.
    expect(second.appointmentId).toBe(first.appointmentId);
    expect(await prisma.appointment.count()).toBe(1);
  });
});

describe('createBooking — validación de entrada', () => {
  it('rechaza un profesional inexistente sin tocar la base', async () => {
    const result = await createBooking(prisma, { shopId: shopA }, {
      ...baseCommand(),
      professionalId: 'no-existe',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('FORBIDDEN');
  });

  it('rechaza una fecha inválida', async () => {
    const result = await createBooking(prisma, { shopId: shopA }, {
      ...baseCommand(),
      startTime: new Date('fecha-mala'),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('INVALID_TIME');
  });
});

describe('createBooking — sede sin horario configurado (falla cerrado)', () => {
  it('rechaza toda reserva si la sede no tiene ShopAvailability ese día', async () => {
    // Decisión de diseño de T11: sin horario configurado, la sede se considera CERRADA.
    //
    // Es deliberado y conservador: aceptar reservas "porque no hay horario definido"
    // permitiría citas a las 3 de la madrugada en una clínica recién creada. El coste es
    // que el onboarding DEBE configurar el horario antes de poder recibir citas.
    const sinHorario = await prisma.shop.create({ data: { timezone: 'UTC', name: 'Clínica sin horario' } });
    const pro = await prisma.professional.create({
      data: { shopId: sinHorario.id, name: 'Dr. Nuevo' },
    });
    const svc = await prisma.service.create({
      data: {
        shopId: sinHorario.id, name: 'Consulta', priceMinor: 4000,
        duration: 30, serviceType: 'CONSULTATION',
      },
    });

    const result = await createBooking(prisma, { shopId: sinHorario.id }, {
      professionalId: pro.id,
      serviceId: svc.id,
      clientName: 'Paciente',
      clientPhone: '+18095558888',
      startTime: START,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('OUTSIDE_BUSINESS_HOURS');
  });
});
