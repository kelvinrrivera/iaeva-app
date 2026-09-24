/**
 * SEC-01 / SEC-03 — Aislamiento entre tenants a nivel de datos (T05, matriz 05-VALIDACION).
 *
 * Qué demuestra esta prueba
 * -------------------------
 * Que las consultas con alcance de tenant no devuelven ni modifican datos de otro shop,
 * usando el caso que más se parece a un fallo real: **dos clínicas con un paciente que
 * tiene el mismo número de teléfono y un nombre parecido**. Es el escenario en el que un
 * filtro olvidado pasa inadvertido, porque los datos «cuadran».
 *
 * Qué NO demuestra
 * ----------------
 * No prueba las rutas HTTP ni los guards de sesión: eso es T04 y necesita levantar la
 * aplicación. Aquí se fija el invariante de datos sobre el que se apoya todo lo demás.
 * Tampoco prueba RLS: Prisma se conecta con un rol propietario que lo evitaría, y el
 * propio plan advierte de ello.
 *
 * Datos: enteramente sintéticos. Ningún dato real de paciente, según la restricción del
 * encargo.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  pushSchema,
  type EphemeralDatabase,
} from './setup';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

// Mismo teléfono en ambas clínicas: es legítimo y es donde falla un filtro olvidado.
const SHARED_PHONE = '+18090000001';

let shopA: { id: string };
let shopB: { id: string };
let clientA: { id: string };
let clientB: { id: string };

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  pushSchema(db.url);

  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = await prisma.shop.create({ data: { name: 'Clínica Alfa' } });
  shopB = await prisma.shop.create({ data: { name: 'Clínica Beta' } });

  clientA = await prisma.client.create({
    data: { shopId: shopA.id, name: 'María González', phoneNumber: SHARED_PHONE },
  });
  clientB = await prisma.client.create({
    data: { shopId: shopB.id, name: 'María Gonzalez', phoneNumber: SHARED_PHONE },
  });
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

describe('SEC-01 — lectura con alcance de tenant', () => {
  it('el mismo teléfono existe en ambas clínicas sin colisionar', async () => {
    const all = await prisma.client.findMany({ where: { phoneNumber: SHARED_PHONE } });
    expect(all).toHaveLength(2);
  });

  it('una consulta con alcance de A no devuelve el cliente de B', async () => {
    const found = await prisma.client.findMany({
      where: { shopId: shopA.id, phoneNumber: SHARED_PHONE },
    });
    expect(found).toHaveLength(1);
    expect(found[0].id).toBe(clientA.id);
    expect(found.map((c) => c.id)).not.toContain(clientB.id);
  });

  it('pedir un id de B con alcance de A no devuelve nada', async () => {
    // Equivale a manipular el id en la URL: debe resultar en "no existe", no en datos.
    const leaked = await prisma.client.findFirst({
      where: { id: clientB.id, shopId: shopA.id },
    });
    expect(leaked).toBeNull();
  });
});

describe('SEC-01 — mutación con alcance de tenant', () => {
  it('un update con alcance de A no modifica el cliente de B', async () => {
    const before = await prisma.client.findUniqueOrThrow({ where: { id: clientB.id } });

    const result = await prisma.client.updateMany({
      where: { id: clientB.id, shopId: shopA.id },
      data: { name: 'NOMBRE INYECTADO POR A' },
    });

    expect(result.count).toBe(0);

    const after = await prisma.client.findUniqueOrThrow({ where: { id: clientB.id } });
    expect(after.name).toBe(before.name);
  });

  it('un delete con alcance de A no borra el cliente de B', async () => {
    const result = await prisma.client.deleteMany({
      where: { id: clientB.id, shopId: shopA.id },
    });
    expect(result.count).toBe(0);

    const survivor = await prisma.client.findUnique({ where: { id: clientB.id } });
    expect(survivor).not.toBeNull();
  });
});

describe('SEC-01 — citas por tenant', () => {
  it('las citas de B no aparecen en un listado con alcance de A', async () => {
    const professionalB = await prisma.professional.create({
      data: { shopId: shopB.id, name: 'Dra. Beta' },
    });

    const serviceB = await prisma.service.create({
      data: {
        shopId: shopB.id,
        name: 'Consulta de revisión',
        priceMinor: 4500,
        duration: 30,
        serviceType: 'CONSULTATION',
      },
    });

    const appt = await prisma.appointment.create({
      data: {
        shopId: shopB.id,
        professionalId: professionalB.id,
        serviceId: serviceB.id,
        clientId: clientB.id,
        clientName: 'María Gonzalez',
        clientWhatsApp: SHARED_PHONE,
        startTime: new Date('2026-10-01T10:00:00Z'),
        endTime: new Date('2026-10-01T10:30:00Z'),
      },
    });

    const listedForA = await prisma.appointment.findMany({ where: { shopId: shopA.id } });
    expect(listedForA.map((a) => a.id)).not.toContain(appt.id);

    const countB = await prisma.appointment.count({ where: { shopId: shopB.id } });
    expect(countB).toBe(1);
  });
});
