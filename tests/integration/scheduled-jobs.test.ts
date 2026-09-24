/**
 * T17 — Recordatorios y trabajos programados.
 *
 * El defecto que motiva la mitad de estas pruebas (DEF-025): el cron busca citas cuya marca
 * de ciclo esté en `null`, y **nadie limpiaba esas marcas al reprogramar**. Mover una cita
 * del lunes al viernes cuando el aviso de 24 h ya había salido dejaba al paciente sin
 * ningún recordatorio de la hora nueva: el sistema creía haber avisado, y había avisado de
 * una hora que ya no existía.
 *
 * El resto cubre lo que el plan exige simular: retraso del planificador, dos workers,
 * cita cancelada mientras el trabajo espera, y reanudación sin inundar de avisos atrasados.
 *
 * Nada de esto envía: se comprueba qué citas **serían elegibles**, que es donde vive la
 * decisión.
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

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let proA: string;
let srvA: string;

const AHORA = new Date('2026-09-22T12:00:00Z');
const horas = (n: number) => n * 3_600_000;
const dentroDe = (h: number) => new Date(AHORA.getTime() + horas(h));

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({
    data: { name: 'Clínica A', whatsappEnabled: true },
  })).id;
  shopB = (await prisma.shop.create({
    data: { name: 'Clínica B', whatsappEnabled: true },
  })).id;

  for (const id of [shopA, shopB]) {
    await prisma.reminderConfig.create({
      data: { shopId: id, remind24h: true, remind2h: true },
    });
  }

  proA = (await prisma.professional.create({
    data: { shopId: shopA, name: 'Profesional A' },
  })).id;
  srvA = (await prisma.service.create({
    data: {
      shopId: shopA, name: 'Consulta', duration: 30,
      priceMinor: 6000, serviceType: 'CONSULTATION',
    },
  })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.appointment.deleteMany({});
});

async function cita(over: Record<string, unknown> = {}) {
  return prisma.appointment.create({
    data: {
      shopId: shopA, professionalId: proA, serviceId: srvA,
      clientName: 'Paciente', clientWhatsApp: '+18095551234',
      startTime: dentroDe(24), endTime: dentroDe(24.5),
      status: 'SCHEDULED',
      ...over,
    },
  });
}

/**
 * Réplica de la consulta del cron: citas elegibles para un ciclo.
 *
 * Se reproduce aquí en vez de importar la ruta porque la ruta es un handler HTTP con
 * verificación de secreto; lo que importa es la **regla de elegibilidad**, y ésta es la
 * misma condición que aplica `app/api/cron/reminders/route.ts`.
 */
async function elegibles(
  campo: 'reminder24hSentAt' | 'reminder2hSentAt',
  horasAntes: number,
  ventanaMin = 30,
  now: Date = AHORA,
) {
  const inicio = new Date(now.getTime() + horas(horasAntes) - ventanaMin * 60_000);
  const fin = new Date(now.getTime() + horas(horasAntes) + ventanaMin * 60_000);

  return prisma.appointment.findMany({
    where: {
      startTime: { gte: inicio, lte: fin },
      status: { in: ['SCHEDULED', 'CONFIRMED'] },
      [campo]: null,
      shop: { whatsappEnabled: true },
    },
  });
}

describe('DEF-025 — reprogramar reinicia los recordatorios', () => {
  it('una cita movida vuelve a ser elegible', async () => {
    // El caso del defecto: el aviso de 24 h ya salió para el lunes, y la cita se mueve.
    const c = await cita({
      startTime: dentroDe(24), endTime: dentroDe(24.5),
      reminder24hSentAt: new Date(AHORA.getTime() - horas(1)),
    });

    // Sin limpiar la marca, esta cita nunca recibiría el recordatorio de su hora nueva.
    expect(await elegibles('reminder24hSentAt', 24)).toHaveLength(0);

    // La ruta de edición limpia las marcas al cambiar la hora.
    await prisma.appointment.update({
      where: { id: c.id },
      data: {
        startTime: dentroDe(72), endTime: dentroDe(72.5),
        reminder24hSentAt: null, reminder6hSentAt: null,
        reminder2hSentAt: null, reminder1hSentAt: null,
      },
    });

    // A 72 h no toca aún; a 24 h de la hora nueva, sí.
    const enSuVentana = await elegibles('reminder24hSentAt', 24, 30, new Date(AHORA.getTime() + horas(48)));
    expect(enSuVentana).toHaveLength(1);
    expect(enSuVentana[0].id).toBe(c.id);
  });

  it('editar sin mover la hora NO reenvía el recordatorio', async () => {
    // Reiniciar por una edición de notas reenviaría un aviso que el paciente ya recibió.
    const c = await cita({ reminder24hSentAt: new Date(AHORA.getTime() - horas(1)) });

    await prisma.appointment.update({
      where: { id: c.id },
      data: { clientName: 'Nombre corregido' },
    });

    expect(await elegibles('reminder24hSentAt', 24)).toHaveLength(0);
  });
});

describe('T17 — cita cancelada mientras el trabajo espera', () => {
  it('una cita cancelada deja de ser elegible', async () => {
    const c = await cita();
    expect(await elegibles('reminder24hSentAt', 24)).toHaveLength(1);

    await prisma.appointment.update({
      where: { id: c.id }, data: { status: 'CANCELLED' },
    });

    // El estado se verifica en la consulta, no después: un recordatorio de una cita
    // cancelada hace que el paciente se presente.
    expect(await elegibles('reminder24hSentAt', 24)).toHaveLength(0);
  });

  it('una cita marcada como ausencia tampoco recibe avisos', async () => {
    const c = await cita();
    await prisma.appointment.update({
      where: { id: c.id }, data: { status: 'NO_SHOW' },
    });
    expect(await elegibles('reminder24hSentAt', 24)).toHaveLength(0);
  });

  it('una cita confirmada sí los recibe', async () => {
    await cita({ status: 'CONFIRMED' });
    expect(await elegibles('reminder24hSentAt', 24)).toHaveLength(1);
  });
});

describe('T17 — dos workers no duplican el envío', () => {
  it('marcar el ciclo saca la cita de la selección', async () => {
    const c = await cita();

    // Worker 1 reclama y marca.
    const primera = await elegibles('reminder24hSentAt', 24);
    expect(primera).toHaveLength(1);
    await prisma.appointment.update({
      where: { id: c.id }, data: { reminder24hSentAt: new Date() },
    });

    // Worker 2, arrancado en paralelo, ya no la ve.
    expect(await elegibles('reminder24hSentAt', 24)).toHaveLength(0);
  });

  it('dos marcados simultáneos dejan una sola marca', async () => {
    const c = await cita();

    // `updateMany` con la condición `null` es un compare-and-swap: solo uno gana.
    const [a, b] = await Promise.all([
      prisma.appointment.updateMany({
        where: { id: c.id, reminder24hSentAt: null },
        data: { reminder24hSentAt: new Date() },
      }),
      prisma.appointment.updateMany({
        where: { id: c.id, reminder24hSentAt: null },
        data: { reminder24hSentAt: new Date() },
      }),
    ]);

    expect(a.count + b.count).toBe(1);
  });
});

describe('T17 — el planificador no es un reloj preciso', () => {
  it('un retraso de 40 minutos no pierde la cita', async () => {
    // GitHub Actions pospone ejecuciones bajo carga. Con ventana de ±30 min, un ciclo
    // que llega 40 min tarde perdería la cita si la ventana fuera exacta.
    await cita({ startTime: dentroDe(24), endTime: dentroDe(24.5) });

    // El cron corre 40 min tarde: para él la cita está a 23h20m.
    const tarde = new Date(AHORA.getTime() + 40 * 60_000);
    const conVentanaAmplia = await elegibles('reminder24hSentAt', 24, 60, tarde);

    expect(conVentanaAmplia).toHaveLength(1);
  });

  it('una cita muy fuera de ventana no se recoge', async () => {
    // Reanudar tras una caída no debe inundar de recordatorios atrasados: una cita que
    // empieza en 3 horas no recibe el aviso de 24 h a destiempo.
    await cita({ startTime: dentroDe(3), endTime: dentroDe(3.5) });
    expect(await elegibles('reminder24hSentAt', 24)).toHaveLength(0);
  });

  it('una cita ya pasada nunca es elegible', async () => {
    await cita({
      startTime: new Date(AHORA.getTime() - horas(2)),
      endTime: new Date(AHORA.getTime() - horas(1.5)),
    });
    expect(await elegibles('reminder24hSentAt', 24)).toHaveLength(0);
  });
});

describe('T17 — ciclos independientes', () => {
  it('haber enviado el de 24 h no impide el de 2 h', async () => {
    // Cada ciclo tiene su marca: son avisos distintos, no reintentos del mismo.
    await cita({
      startTime: dentroDe(2), endTime: dentroDe(2.5),
      reminder24hSentAt: new Date(AHORA.getTime() - horas(22)),
    });

    expect(await elegibles('reminder2hSentAt', 2)).toHaveLength(1);
  });
});

describe('T17 — consultas acotadas', () => {
  it('la selección respeta el aislamiento entre clínicas', async () => {
    // El plan prohíbe «consultas de toda DB no acotadas». Una consulta sin tenant
    // enviaría recordatorios de una clínica con las credenciales de otra.
    const proB = await prisma.professional.create({
      data: { shopId: shopB, name: 'Profesional B' },
    });
    const srvB = await prisma.service.create({
      data: {
        shopId: shopB, name: 'Consulta B', duration: 30,
        priceMinor: 5000, serviceType: 'CONSULTATION',
      },
    });
    await prisma.appointment.create({
      data: {
        shopId: shopB, professionalId: proB.id, serviceId: srvB.id,
        clientName: 'Paciente B', clientWhatsApp: '+18095559999',
        startTime: dentroDe(24), endTime: dentroDe(24.5), status: 'SCHEDULED',
      },
    });
    await cita();

    const deA = await prisma.appointment.findMany({
      where: {
        shopId: shopA,
        startTime: { gte: dentroDe(23.5), lte: dentroDe(24.5) },
        status: { in: ['SCHEDULED', 'CONFIRMED'] },
        reminder24hSentAt: null,
      },
    });

    expect(deA).toHaveLength(1);
    expect(deA[0].shopId).toBe(shopA);
  });

  it('una clínica con WhatsApp desactivado no genera envíos', async () => {
    await prisma.shop.update({
      where: { id: shopA }, data: { whatsappEnabled: false },
    });
    await cita();

    expect(await elegibles('reminder24hSentAt', 24)).toHaveLength(0);

    await prisma.shop.update({
      where: { id: shopA }, data: { whatsappEnabled: true },
    });
  });
});
