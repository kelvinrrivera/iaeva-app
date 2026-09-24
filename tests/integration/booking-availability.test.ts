/**
 * T11–T12 — Reglas de disponibilidad en el servicio único de reservas.
 *
 * `createBooking` ya impedía la doble reserva (DEF-001), pero **aceptaba cualquier hora**:
 * madrugada, domingo cerrado, o encima de una pausa de comida. La restricción de exclusión
 * solo compara citas entre sí; no sabe nada de horarios laborales.
 *
 * 01-ESPECIFICACION §6 lo exige explícitamente: «Reservas: intervalo semiabierto
 * [inicio,fin), buffers incluidos, límites por sede, cierre, profesional y bloqueos».
 *
 * Las reglas que se fijan aquí NO son inventadas: se extraen de
 * `lib/whatsapp/slot-optimizer.ts`, que es el código que hoy calcula qué huecos se ofrecen
 * al paciente. Si el optimizador ofrece un hueco, la reserva debe aceptarlo; si no lo
 * ofrece, la reserva debe rechazarlo. Lo contrario significa que el bot ofrece horas que
 * luego el servidor rechaza, o peor, que acepta horas que nunca debió ofrecer.
 *
 * Reglas verificadas:
 *   - horario de sede (`ShopAvailability`) por día de la semana;
 *   - horario del profesional (`Availability`), que se INTERSECA con el de la sede;
 *   - `TimeBlock` (pausas, ausencias);
 *   - `WalkIn` en curso;
 *   - `bufferTime` del servicio, que ocupa agenda aunque no sea atención.
 *
 * Datos sintéticos. Fechas fijas para que el resultado no dependa del día de ejecución.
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

let shopId: string;
let professionalId: string;
let serviceId: string;

/**
 * 2026-12-07 es LUNES (dayOfWeek = 1); 2026-12-06 es DOMINGO (dayOfWeek = 0).
 *
 * Las horas se construyen en hora LOCAL porque `ShopAvailability.startTime` es "HH:mm"
 * local, y así es como lo interpreta `slot-optimizer`.
 */
function localDate(day: number, hour: number, minute = 0): Date {
  return new Date(2026, 11, day, hour, minute, 0, 0);
}

const MONDAY = 7;
const SUNDAY = 6;

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopId = (await prisma.shop.create({ data: { name: 'Clínica Horarios' } })).id;
  professionalId = (
    await prisma.professional.create({ data: { shopId, name: 'Dra. Horario' } })
  ).id;
  serviceId = (
    await prisma.service.create({
      data: { shopId, name: 'Consulta', priceMinor: 5000, duration: 30, serviceType: 'CONSULTATION' },
    })
  ).id;

  // La sede abre lunes de 09:00 a 17:00. El domingo NO tiene fila: está cerrada.
  await prisma.shopAvailability.create({
    data: { shopId, dayOfWeek: 1, startTime: '09:00', endTime: '17:00' },
  });
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.appointment.deleteMany({});
  await prisma.timeBlock.deleteMany({});
  await prisma.walkIn.deleteMany({});
  await prisma.availability.deleteMany({});
});

const cmd = (startTime: Date) => ({
  professionalId,
  serviceId,
  clientName: 'Paciente Sintético',
  clientPhone: '+18095551234',
  startTime,
});

describe('T11 — horario de la sede', () => {
  it('acepta una hora dentro del horario de apertura', async () => {
    const r = await createBooking(prisma, { shopId }, cmd(localDate(MONDAY, 10)));
    expect(r.ok).toBe(true);
  });

  it('rechaza una hora antes de abrir', async () => {
    const r = await createBooking(prisma, { shopId }, cmd(localDate(MONDAY, 7)));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('OUTSIDE_BUSINESS_HOURS');
  });

  it('rechaza una cita que empieza dentro pero TERMINA después del cierre', async () => {
    // 16:45 + 30 min = 17:15 > 17:00. Comprobar solo el inicio dejaría pasar esto.
    const r = await createBooking(prisma, { shopId }, cmd(localDate(MONDAY, 16, 45)));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('OUTSIDE_BUSINESS_HOURS');
  });

  it('acepta una cita que termina justo al cierre', async () => {
    // 16:30 + 30 = 17:00 exacto. El intervalo es semiabierto: esto cabe.
    const r = await createBooking(prisma, { shopId }, cmd(localDate(MONDAY, 16, 30)));
    expect(r.ok).toBe(true);
  });

  it('rechaza un día en el que la sede está cerrada', async () => {
    const r = await createBooking(prisma, { shopId }, cmd(localDate(SUNDAY, 11)));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('OUTSIDE_BUSINESS_HOURS');
  });
});

describe('T11 — horario del profesional', () => {
  it('interseca con el de la sede: fuera del turno del profesional se rechaza', async () => {
    // La profesional solo trabaja de 09:00 a 13:00, aunque la sede cierre a las 17:00.
    await prisma.availability.create({
      data: { professionalId, dayOfWeek: 1, startTime: '09:00', endTime: '13:00' },
    });

    const dentro = await createBooking(prisma, { shopId }, cmd(localDate(MONDAY, 10)));
    expect(dentro.ok).toBe(true);

    const fuera = await createBooking(prisma, { shopId }, cmd(localDate(MONDAY, 15)));
    expect(fuera.ok).toBe(false);
    if (fuera.ok) return;
    expect(fuera.code).toBe('OUTSIDE_BUSINESS_HOURS');
  });

  it('sin fila de Availability, se usa el horario de la sede', async () => {
    // Mismo fallback que slot-optimizer: una clínica recién creada que solo configuró
    // el horario general debe poder recibir citas.
    const r = await createBooking(prisma, { shopId }, cmd(localDate(MONDAY, 15)));
    expect(r.ok).toBe(true);
  });
});

describe('T12 — bloqueos de agenda', () => {
  it('rechaza una cita que solapa con un TimeBlock', async () => {
    await prisma.timeBlock.create({
      data: {
        professionalId,
        name: 'Pausa de comida',
        type: 'BREAK',
        startTime: localDate(MONDAY, 13),
        endTime: localDate(MONDAY, 14),
      },
    });

    const r = await createBooking(prisma, { shopId }, cmd(localDate(MONDAY, 13, 30)));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('SLOT_TAKEN');
  });

  it('permite una cita contigua a un TimeBlock', async () => {
    await prisma.timeBlock.create({
      data: {
        professionalId,
        name: 'Pausa de comida',
        type: 'BREAK',
        startTime: localDate(MONDAY, 13),
        endTime: localDate(MONDAY, 14),
      },
    });

    const r = await createBooking(prisma, { shopId }, cmd(localDate(MONDAY, 14)));
    expect(r.ok).toBe(true);
  });

  it('rechaza una cita que solapa con un WalkIn en curso', async () => {
    await prisma.walkIn.create({
      data: {
        shopId,
        professionalId,
        clientName: 'Paciente sin cita',
        position: 1,
        arrivedAt: localDate(MONDAY, 11),
        estimatedEnd: localDate(MONDAY, 11, 30),
        status: 'IN_PROGRESS',
      },
    });

    const r = await createBooking(prisma, { shopId }, cmd(localDate(MONDAY, 11, 15)));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('SLOT_TAKEN');
  });

  it('un WalkIn ya terminado no bloquea el hueco', async () => {
    await prisma.walkIn.create({
      data: {
        shopId,
        professionalId,
        clientName: 'Paciente atendido',
        position: 1,
        arrivedAt: localDate(MONDAY, 11),
        estimatedEnd: localDate(MONDAY, 11, 30),
        status: 'DONE',
      },
    });

    const r = await createBooking(prisma, { shopId }, cmd(localDate(MONDAY, 11, 15)));
    expect(r.ok).toBe(true);
  });
});

describe('T12 — bufferTime del servicio', () => {
  it('el buffer ocupa agenda: impide una cita inmediatamente posterior', async () => {
    // Servicio de 30 min con 15 de buffer: ocupa 45 en la agenda.
    const conBuffer = await prisma.service.create({
      data: {
        shopId, name: 'Con buffer', priceMinor: 5000, duration: 30,
        bufferTime: 15, serviceType: 'TREATMENT',
      },
    });

    const first = await createBooking(prisma, { shopId }, {
      ...cmd(localDate(MONDAY, 10)),
      serviceId: conBuffer.id,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // La cita reserva hasta las 10:45 (30 + 15 de buffer).
    expect(first.endsAt.getMinutes()).toBe(45);

    // Una cita a las 10:30 caería dentro del buffer.
    const second = await createBooking(prisma, { shopId }, {
      ...cmd(localDate(MONDAY, 10, 30)),
      serviceId: conBuffer.id,
      clientPhone: '+18095559999',
    });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe('SLOT_TAKEN');
  });
});

describe('T11 — aislamiento entre tenants en las reglas de horario', () => {
  it('el horario de otra clínica no habilita huecos en esta', async () => {
    // Otra clínica abre los domingos. Eso no debe permitir reservar el domingo aquí.
    const otro = await prisma.shop.create({ data: { name: 'Clínica Domingos' } });
    await prisma.shopAvailability.create({
      data: { shopId: otro.id, dayOfWeek: 0, startTime: '08:00', endTime: '20:00' },
    });

    const r = await createBooking(prisma, { shopId }, cmd(localDate(SUNDAY, 11)));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('OUTSIDE_BUSINESS_HOURS');
  });
});
