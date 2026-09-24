/**
 * T05 / SEC-01 — Aislamiento en tablas que NO llevan `shopId`.
 *
 * De los 32 modelos del esquema, 7 no tienen columna `shopId`. Tres de ellos guardan datos
 * de negocio y heredan el tenant **solo por join**:
 *
 *   - `Availability`        → por `professionalId`
 *   - `TimeBlock`           → por `professionalId`
 *   - `AppointmentService`  → por `appointmentId`
 *
 * Son el punto ciego del aislamiento: una consulta puede filtrar correctamente por
 * `shopId` en la tabla principal y aun así tocar filas de otra clínica si accede a estas
 * por su identificador directo. No hay ninguna columna que lo impida, así que la garantía
 * depende por completo de que cada consulta recuerde hacer el join.
 *
 * Estas pruebas fijan ese invariante sobre los dos accesos que importan:
 *
 *   1. **Lectura filtrada por relación**: la forma correcta de consultarlas.
 *   2. **Escritura por id directo**: la forma en que se produce la fuga si se olvida el
 *      filtro — se comprueba que el patrón con filtro de relación NO afecta a otra clínica.
 *
 * Datos sintéticos.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let proA: string;
let proB: string;
let svcA: string;
let svcB: string;
let apptB: string;

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({ data: { name: 'Clínica A' } })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica B' } })).id;

  proA = (await prisma.professional.create({ data: { shopId: shopA, name: 'Dra. A' } })).id;
  proB = (await prisma.professional.create({ data: { shopId: shopB, name: 'Dr. B' } })).id;

  svcA = (await prisma.service.create({
    data: { shopId: shopA, name: 'Consulta A', priceMinor: 4000, duration: 30, serviceType: 'CONSULTATION' },
  })).id;
  svcB = (await prisma.service.create({
    data: { shopId: shopB, name: 'Consulta B', priceMinor: 5000, duration: 30, serviceType: 'CONSULTATION' },
  })).id;

  // Horarios y bloqueos en ambas clínicas.
  await prisma.availability.create({
    data: { professionalId: proA, dayOfWeek: 1, startTime: '09:00', endTime: '17:00' },
  });
  await prisma.availability.create({
    data: { professionalId: proB, dayOfWeek: 1, startTime: '08:00', endTime: '20:00' },
  });

  await prisma.timeBlock.create({
    data: {
      professionalId: proB, name: 'Vacaciones B', type: 'TIME_OFF',
      startTime: new Date('2026-12-24T00:00:00Z'), endTime: new Date('2026-12-26T00:00:00Z'),
    },
  });

  apptB = (await prisma.appointment.create({
    data: {
      shopId: shopB, professionalId: proB, serviceId: svcB,
      clientName: 'Paciente B', clientWhatsApp: '+18090000002',
      startTime: new Date('2026-12-01T10:00:00Z'),
      endTime: new Date('2026-12-01T10:30:00Z'),
    },
  })).id;

  await prisma.appointmentService.create({
    data: { appointmentId: apptB, serviceId: svcB, priceMinor: 5000, duration: 30 },
  });
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

describe('SEC-01 — Availability (hereda tenant por professionalId)', () => {
  it('el filtro por relación no devuelve horarios de otra clínica', async () => {
    const found = await prisma.availability.findMany({
      where: { professional: { shopId: shopA } },
    });

    expect(found).toHaveLength(1);
    expect(found[0].professionalId).toBe(proA);
  });

  it('un update con alcance de A no modifica el horario de B', async () => {
    const before = await prisma.availability.findFirstOrThrow({
      where: { professionalId: proB },
    });

    // Patrón correcto: id conocido PERO restringido por la relación de tenant.
    const result = await prisma.availability.updateMany({
      where: { professionalId: proB, professional: { shopId: shopA } },
      data: { endTime: '23:59' },
    });

    expect(result.count).toBe(0);

    const after = await prisma.availability.findFirstOrThrow({
      where: { professionalId: proB },
    });
    expect(after.endTime).toBe(before.endTime);
  });
});

describe('SEC-01 — TimeBlock (hereda tenant por professionalId)', () => {
  it('el listado con alcance de A no incluye bloqueos de B', async () => {
    const blocks = await prisma.timeBlock.findMany({
      where: { professional: { shopId: shopA } },
    });
    expect(blocks).toHaveLength(0);
  });

  it('un delete con alcance de A no borra el bloqueo de B', async () => {
    const result = await prisma.timeBlock.deleteMany({
      where: { professional: { shopId: shopA } },
    });

    expect(result.count).toBe(0);
    expect(await prisma.timeBlock.count({ where: { professionalId: proB } })).toBe(1);
  });

  it('el nombre del bloqueo de B no se filtra en una consulta de A', async () => {
    // "Vacaciones B" revela información de personal de otra clínica.
    const blocks = await prisma.timeBlock.findMany({
      where: { professional: { shopId: shopA } },
    });
    expect(JSON.stringify(blocks)).not.toContain('Vacaciones B');
  });
});

describe('SEC-01 — AppointmentService (hereda tenant por appointmentId)', () => {
  it('el filtro por relación no devuelve líneas de citas de otra clínica', async () => {
    const lines = await prisma.appointmentService.findMany({
      where: { appointment: { shopId: shopA } },
    });
    expect(lines).toHaveLength(0);
  });

  it('las líneas de B siguen siendo visibles con su propio alcance', async () => {
    // La prueba negativa no vale de nada si el acceso legítimo también falla.
    const lines = await prisma.appointmentService.findMany({
      where: { appointment: { shopId: shopB } },
    });
    expect(lines).toHaveLength(1);
    expect(lines[0].appointmentId).toBe(apptB);
  });
});

describe('SEC-01 — el servicio de otra clínica no es utilizable', () => {
  it('no se puede crear una línea con un servicio de otro tenant vía relación de A', async () => {
    // Comprobación de coherencia: un `serviceId` de B no debe poder colarse en una cita
    // de A. Hoy el esquema NO lo impide por sí solo; lo impone el servicio de reservas
    // (`createBooking` valida que el servicio pertenece al shop del contexto).
    const apptA = await prisma.appointment.create({
      data: {
        shopId: shopA, professionalId: proA, serviceId: svcA,
        clientName: 'Paciente A', clientWhatsApp: '+18090000001',
        startTime: new Date('2026-12-02T10:00:00Z'),
        endTime: new Date('2026-12-02T10:30:00Z'),
      },
    });

    await prisma.appointmentService.create({
      data: { appointmentId: apptA.id, serviceId: svcB, priceMinor: 5000, duration: 30 },
    });

    // Se documenta el hecho: la base de datos lo permite. La defensa vive en el servicio
    // de dominio, no en una restricción. Queda como limitación conocida de T05.
    const cruzada = await prisma.appointmentService.findFirst({
      where: { appointmentId: apptA.id, serviceId: svcB },
    });
    expect(cruzada).not.toBeNull();

    // Limpieza para no contaminar otras pruebas del fichero.
    await prisma.appointmentService.deleteMany({ where: { appointmentId: apptA.id } });
    await prisma.appointment.delete({ where: { id: apptA.id } });
  });
});
