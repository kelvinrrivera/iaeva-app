/**
 * T19 — Derechos del paciente: acceso, exportación y supresión.
 *
 * La afirmación que estas pruebas defienden es una sola: **una supresión que conserva
 * datos no se marca `completed`**.
 *
 * Importa porque cambia lo que se le dice a la persona. «Se han borrado todos tus datos»
 * es falso si las facturas se conservan por obligación fiscal, y esa falsedad convierte un
 * trámite correcto en una infracción. El estado `partially_retained` existe justamente
 * para no tener que elegir entre mentir y no responder.
 *
 * Datos sintéticos.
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
import {
  exportSubjectData,
  eraseSubjectData,
  canClaimFullErasure,
} from '@/lib/privacy/subject-rights';
import { recordConsent } from '@/lib/privacy/consent';
import {
  recordDeletionRequest,
  getDeletionRequestStatus,
  completeDeletionRequest,
} from '@/lib/privacy/requests';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let proA: string;
let srvA: string;

const AHORA = new Date('2026-09-23T12:00:00Z');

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
  await prisma.chatHistory.deleteMany({});
  await prisma.consentEvent.deleteMany({});
  await prisma.appointment.deleteMany({});
  await prisma.client.deleteMany({});
});

/** Paciente con historial completo: conversación, cita y consentimiento. */
async function pacienteConHistorial(shopId = shopA, tel = '+18095558001') {
  const client = await prisma.client.create({
    data: { shopId, name: 'Paciente A', phoneNumber: tel, email: 'a@ejemplo.test' },
  });

  await prisma.chatHistory.createMany({
    data: [
      { shopId, clientId: client.id, role: 'user', content: 'Hola', phoneNumber: tel },
      { shopId, clientId: client.id, role: 'assistant', content: '¿Te ayudo?', phoneNumber: tel },
    ],
  });

  await prisma.appointment.create({
    data: {
      shopId, professionalId: proA, serviceId: srvA, clientId: client.id,
      clientName: 'Paciente A', clientWhatsApp: tel,
      startTime: new Date('2026-09-20T10:00:00Z'),
      endTime: new Date('2026-09-20T10:30:00Z'),
      status: 'COMPLETED', paidAmountMinor: 6000,
    },
  });

  await recordConsent(prisma, { shopId }, {
    clientId: client.id, purpose: 'marketing', channel: 'whatsapp',
    granted: true, noticeVersion: 'v1',
  });

  return client.id;
}

describe('T19 — exportación de datos propios', () => {
  it('incluye conversaciones, citas y consentimientos', async () => {
    const clientId = await pacienteConHistorial();

    const exp = await exportSubjectData(prisma, { shopId: shopA }, clientId, { now: AHORA });

    expect(exp).not.toBeNull();
    expect(exp!.conversations).toHaveLength(2);
    expect(exp!.appointments).toHaveLength(1);
    expect(exp!.consents).toHaveLength(1);
    expect(exp!.client.phoneNumber).toBe('+18095558001');
  });

  it('declara lo que deja fuera', async () => {
    // Un export silencioso sobre sus omisiones hace creer que no hay más datos.
    const clientId = await pacienteConHistorial();
    const exp = await exportSubjectData(prisma, { shopId: shopA }, clientId);

    expect(exp!.excluded.length).toBeGreaterThan(0);
    expect(exp!.excluded.join(' ')).toMatch(/notas internas/i);
  });

  it('no exporta datos de un paciente de otra clínica', async () => {
    const clientId = await pacienteConHistorial();

    // Un export es donde una consulta mal filtrada entrega datos ajenos en un fichero que
    // se descarga y se reenvía.
    const exp = await exportSubjectData(prisma, { shopId: shopB }, clientId);
    expect(exp).toBeNull();
  });

  it('un paciente inexistente devuelve null, no un export vacío', async () => {
    // Un export vacío se leería como «no tenemos nada tuyo», que es una afirmación
    // distinta de «no encontramos a esa persona».
    const exp = await exportSubjectData(prisma, { shopId: shopA }, 'no_existe');
    expect(exp).toBeNull();
  });

  it('no incluye conversaciones de otro paciente con el mismo teléfono', async () => {
    const a = await pacienteConHistorial(shopA, '+18095558001');
    const b = await prisma.client.create({
      data: { shopId: shopA, name: 'Otro', phoneNumber: '+18095558002' },
    });
    await prisma.chatHistory.create({
      data: {
        shopId: shopA, clientId: b.id, role: 'user',
        content: 'Mensaje de otra persona', phoneNumber: '+18095558002',
      },
    });

    const exp = await exportSubjectData(prisma, { shopId: shopA }, a);
    const textos = exp!.conversations.map((c) => c.content).join(' ');
    expect(textos).not.toContain('otra persona');
  });
});

describe('T19 — la supresión no se declara completa si conserva datos', () => {
  it('con factura pendiente de conservar, el estado es partially_retained', async () => {
    const clientId = await pacienteConHistorial();

    const recibo = await eraseSubjectData(prisma, { shopId: shopA }, clientId, { now: AHORA });

    expect(recibo!.status).toBe('partially_retained');
    expect(recibo!.status).not.toBe('completed');
    expect(canClaimFullErasure(recibo!)).toBe(false);
  });

  it('el recibo dice qué se conserva y por qué, categoría a categoría', async () => {
    // «Motivos legales» como excusa global no sirve: el paciente tiene derecho a saber
    // qué se guarda y hasta cuándo.
    const clientId = await pacienteConHistorial();
    const recibo = await eraseSubjectData(prisma, { shopId: shopA }, clientId, { now: AHORA });

    const facturas = recibo!.retained.find((r) => r.category === 'invoices');
    expect(facturas).toBeDefined();
    expect(facturas!.recordCount).toBe(1);
    expect(facturas!.reason).toMatch(/fiscal|contable/i);

    // Y se declara que la retención NO alcanza al contenido de las conversaciones.
    expect(facturas!.reason).toMatch(/no incluye el contenido/i);
  });

  it('el contenido de las conversaciones sí se borra', async () => {
    const clientId = await pacienteConHistorial();
    await eraseSubjectData(prisma, { shopId: shopA }, clientId, { now: AHORA });

    expect(await prisma.chatHistory.count({ where: { clientId } })).toBe(0);
  });

  it('los datos identificativos se anonimizan', async () => {
    const clientId = await pacienteConHistorial();
    await eraseSubjectData(prisma, { shopId: shopA }, clientId, { now: AHORA });

    const row = await prisma.client.findUniqueOrThrow({ where: { id: clientId } });
    expect(row.name).toBeNull();
    expect(row.email).toBeNull();
    expect(row.phoneNumber).not.toBe('+18095558001');
    expect(row.isActive).toBe(false);
  });

  it('la cita sobrevive porque sostiene el registro económico', async () => {
    // Borrar el cliente dejaría las facturas huérfanas o se las llevaría por delante.
    const clientId = await pacienteConHistorial();
    await eraseSubjectData(prisma, { shopId: shopA }, clientId, { now: AHORA });

    expect(await prisma.appointment.count({ where: { clientId } })).toBe(1);
  });

  it('sin nada que conservar, sí puede declararse completada', async () => {
    // El otro lado: si no hay factura ni consentimiento, `completed` es cierto.
    const client = await prisma.client.create({
      data: { shopId: shopA, name: 'Sin historial', phoneNumber: '+18095558099' },
    });
    await prisma.chatHistory.create({
      data: {
        shopId: shopA, clientId: client.id, role: 'user',
        content: 'Solo un mensaje', phoneNumber: '+18095558099',
      },
    });

    const recibo = await eraseSubjectData(prisma, { shopId: shopA }, client.id, { now: AHORA });

    expect(recibo!.status).toBe('completed');
    expect(canClaimFullErasure(recibo!)).toBe(true);
  });

  it('los consentimientos se conservan como prueba, en favor del paciente', async () => {
    const clientId = await pacienteConHistorial();
    const recibo = await eraseSubjectData(prisma, { shopId: shopA }, clientId, { now: AHORA });

    const consentimientos = recibo!.retained.find((r) => r.category === 'consent_events');
    expect(consentimientos).toBeDefined();
    // Borrarlos impediría demostrar que un contacto anterior estaba permitido.
    expect(consentimientos!.reason).toMatch(/demostrar|prueba/i);
  });

  it('cada categoría retenida declara su plazo', async () => {
    const clientId = await pacienteConHistorial();
    const recibo = await eraseSubjectData(prisma, { shopId: shopA }, clientId, { now: AHORA });

    for (const r of recibo!.retained) {
      // `null` es válido —plazo sin decidir— pero debe ser explícito, no ausente.
      expect(r).toHaveProperty('retainedUntil');
    }
  });
});

describe('T19 — simulación sin efectos', () => {
  it('dryRun informa sin borrar nada', async () => {
    // Poder ver qué pasaría antes de ejecutar algo irreversible.
    const clientId = await pacienteConHistorial();

    const recibo = await eraseSubjectData(prisma, { shopId: shopA }, clientId, {
      now: AHORA, dryRun: true,
    });

    expect(recibo!.deleted.some((d) => d.category === 'chat_content')).toBe(true);
    // Pero los datos siguen ahí.
    expect(await prisma.chatHistory.count({ where: { clientId } })).toBe(2);
    const row = await prisma.client.findUniqueOrThrow({ where: { id: clientId } });
    expect(row.name).toBe('Paciente A');
  });
});

describe('T19 — aislamiento entre clínicas', () => {
  it('no se pueden borrar datos de otra clínica', async () => {
    const clientId = await pacienteConHistorial();

    const recibo = await eraseSubjectData(prisma, { shopId: shopB }, clientId, { now: AHORA });

    expect(recibo).toBeNull();
    // Y nada se tocó.
    expect(await prisma.chatHistory.count({ where: { clientId } })).toBe(2);
    const row = await prisma.client.findUniqueOrThrow({ where: { id: clientId } });
    expect(row.name).toBe('Paciente A');
  });
});

describe('T19 / DEF-017 — notificación de borrado de Meta', () => {
  it('persiste la solicitud antes de devolver un código', async () => {
    // Antes solo se registraba en consola y se devolvía un código aleatorio que no se
    // guardaba: el endpoint de estado respondía «processed» a cualquier código.
    const { confirmationCode } = await recordDeletionRequest(prisma, {
      provider: 'meta',
      externalUserId: 'fb_user_123',
    });

    expect(confirmationCode).toBeTruthy();
    const fila = await prisma.privacyRequest.findFirst({
      where: { confirmationCode },
    });
    expect(fila).not.toBeNull();
  });

  it('no confirma un borrado que no se ha hecho', async () => {
    // IAEVA no almacena el user_id de Facebook, así que normalmente no puede vincular la
    // solicitud con datos propios. Eso es revisión pendiente, no borrado completado.
    const { confirmationCode } = await recordDeletionRequest(prisma, {
      provider: 'meta',
      externalUserId: 'fb_user_sin_vinculo',
    });

    const estado = await getDeletionRequestStatus(prisma, confirmationCode);
    expect(estado?.status).not.toBe('completed');
  });

  it('un código inventado no devuelve estado', async () => {
    // Responder «processed» a cualquier código era exactamente el defecto.
    expect(await getDeletionRequestStatus(prisma, 'codigo_inventado')).toBeNull();
  });

  it('una notificación repetida no crea una segunda solicitud', async () => {
    // Meta reenvía la notificación; dos filas darían dos códigos para el mismo caso.
    const a = await recordDeletionRequest(prisma, {
      provider: 'meta', externalUserId: 'fb_repetido',
    });
    const b = await recordDeletionRequest(prisma, {
      provider: 'meta', externalUserId: 'fb_repetido',
    });

    expect(b.confirmationCode).toBe(a.confirmationCode);
    expect(await prisma.privacyRequest.count({
      where: { externalUserId: 'fb_repetido' },
    })).toBe(1);
  });

  it('el código público no revela la identidad', async () => {
    // El código viaja en una URL que Meta consulta: no puede contener el user_id.
    const { confirmationCode } = await recordDeletionRequest(prisma, {
      provider: 'meta', externalUserId: 'fb_user_secreto_999',
    });

    expect(confirmationCode).not.toContain('fb_user_secreto_999');
    expect(confirmationCode).not.toContain('999');
  });

  it('completar exige decir cuántos registros se borraron', async () => {
    const { confirmationCode } = await recordDeletionRequest(prisma, {
      provider: 'meta', externalUserId: 'fb_completable',
    });

    await completeDeletionRequest(prisma, confirmationCode, { deletedRecords: 3 });

    const estado = await getDeletionRequestStatus(prisma, confirmationCode);
    expect(estado?.status).toBe('completed');
  });
});
