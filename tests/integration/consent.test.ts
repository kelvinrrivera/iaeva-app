/**
 * T08 — Finalidades, consentimiento y baja (MSG-03, PRIV-04).
 *
 * Antes de esta entrega **no existía ningún modelo de consentimiento ni de baja**: no había
 * forma de que un paciente dejara de recibir mensajes de marketing, ni de registrar con qué
 * base se le contacta.
 *
 * Reglas que fija este contrato, tomadas de T08 y 03-CUMPLIMIENTO §2:
 *
 *  - **Las finalidades se separan.** Recordar una cita (servicio) y enviar una promoción
 *    (marketing) son tratamientos distintos. Pedir cita **no** es consentimiento comercial.
 *  - **Revocar marketing no retira los avisos de la cita.** El plan lo exige: «diferenciar
 *    anulación de cita de baja de mensajes».
 *  - **La revocación es inmediata y se revalida antes de enviar.** MSG-03: una baja
 *    mientras el mensaje está en cola debe impedir el envío.
 *  - **El entrenamiento con datos de pacientes está deshabilitado globalmente**, no sujeto
 *    a consentimiento: ninguna configuración puede activarlo.
 *  - **Sin registro no hay marketing.** Ausencia de decisión no es permiso.
 *
 * Datos sintéticos. No se envía ningún mensaje.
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
import { canContact, recordConsent, revokeConsent } from '@/lib/privacy/consent';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let clientA: string;
let clientB: string;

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

  clientA = (await prisma.client.create({
    data: { shopId: shopA, name: 'Paciente A', phoneNumber: '+18095551111' },
  })).id;
  clientB = (await prisma.client.create({
    data: { shopId: shopB, name: 'Paciente B', phoneNumber: '+18095552222' },
  })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.consentEvent.deleteMany({});
});

describe('T08 — las finalidades están separadas', () => {
  it('el servicio y la agenda no requieren consentimiento comercial', async () => {
    // Confirmar una cita que el paciente pidió es la ejecución del servicio.
    const d = await canContact(prisma, { shopId: shopA }, clientA, 'service', 'whatsapp');
    expect(d.allowed).toBe(true);
  });

  it('el marketing está denegado si no hay decisión registrada', async () => {
    // Ausencia de decisión NO es permiso.
    const d = await canContact(prisma, { shopId: shopA }, clientA, 'marketing', 'whatsapp');
    expect(d.allowed).toBe(false);
    expect(d.reasonCode).toBe('NO_CONSENT');
  });

  it('pedir cita no concede permiso de marketing', async () => {
    // El plan: «no convertir una solicitud de cita en permiso de marketing».
    await recordConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'service', channel: 'whatsapp',
      granted: true, noticeVersion: 'aviso-v1',
    });

    const d = await canContact(prisma, { shopId: shopA }, clientA, 'marketing', 'whatsapp');
    expect(d.allowed).toBe(false);
  });

  it('concedido explícitamente, el marketing se permite', async () => {
    await recordConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp',
      granted: true, noticeVersion: 'aviso-v1',
    });

    const d = await canContact(prisma, { shopId: shopA }, clientA, 'marketing', 'whatsapp');
    expect(d.allowed).toBe(true);
    // La decisión registra con qué versión de aviso se concedió.
    expect(d.noticeVersion).toBe('aviso-v1');
  });
});

describe('MSG-03 — la baja es inmediata', () => {
  it('revocar marketing impide el siguiente envío', async () => {
    await recordConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp',
      granted: true, noticeVersion: 'aviso-v1',
    });
    expect((await canContact(prisma, { shopId: shopA }, clientA, 'marketing', 'whatsapp')).allowed).toBe(true);

    await revokeConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp', source: 'patient_reply',
    });

    const d = await canContact(prisma, { shopId: shopA }, clientA, 'marketing', 'whatsapp');
    expect(d.allowed).toBe(false);
    expect(d.reasonCode).toBe('REVOKED');
  });

  it('revocar marketing NO retira los avisos de la cita', async () => {
    // Diferencia clave: darse de baja de promociones no es cancelar la cita ni renunciar
    // a que le recuerden la hora.
    await revokeConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp', source: 'patient_reply',
    });

    const servicio = await canContact(prisma, { shopId: shopA }, clientA, 'service', 'whatsapp');
    expect(servicio.allowed).toBe(true);
  });

  it('la revocación conserva el historial, no borra la concesión', async () => {
    await recordConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp',
      granted: true, noticeVersion: 'aviso-v1',
    });
    await revokeConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp', source: 'patient_reply',
    });

    // Append-only: hay que poder demostrar qué se concedió y cuándo se retiró.
    const eventos = await prisma.consentEvent.findMany({
      where: { shopId: shopA, clientId: clientA, purpose: 'marketing' },
      orderBy: { createdAt: 'asc' },
    });
    expect(eventos).toHaveLength(2);
    expect(eventos[0].granted).toBe(true);
    expect(eventos[1].granted).toBe(false);
  });

  it('volver a conceder tras revocar vuelve a permitir', async () => {
    await revokeConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp', source: 'patient_reply',
    });
    await recordConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp',
      granted: true, noticeVersion: 'aviso-v2',
    });

    const d = await canContact(prisma, { shopId: shopA }, clientA, 'marketing', 'whatsapp');
    expect(d.allowed).toBe(true);
    expect(d.noticeVersion).toBe('aviso-v2');
  });
});

describe('T08 — el consentimiento es por clínica y por canal', () => {
  it('el permiso en una clínica no vale para otra', async () => {
    await recordConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp',
      granted: true, noticeVersion: 'aviso-v1',
    });

    // Mismo paciente, otra clínica: no hereda el permiso.
    const d = await canContact(prisma, { shopId: shopB }, clientB, 'marketing', 'whatsapp');
    expect(d.allowed).toBe(false);
  });

  it('el permiso en un canal no vale para otro', async () => {
    await recordConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'marketing', channel: 'whatsapp',
      granted: true, noticeVersion: 'aviso-v1',
    });

    const email = await canContact(prisma, { shopId: shopA }, clientA, 'marketing', 'email');
    expect(email.allowed).toBe(false);
  });

  it('una consulta con alcance de A no ve eventos de B', async () => {
    await recordConsent(prisma, { shopId: shopB }, {
      clientId: clientB, purpose: 'marketing', channel: 'whatsapp',
      granted: true, noticeVersion: 'aviso-v1',
    });

    const d = await canContact(prisma, { shopId: shopA }, clientB, 'marketing', 'whatsapp');
    expect(d.allowed).toBe(false);
  });
});

describe('T08 — el entrenamiento con datos de pacientes está deshabilitado', () => {
  it('se deniega aunque se registre un consentimiento explícito', async () => {
    // Decisión global del plan maestro, no una preferencia configurable:
    // «No habilitar entrenamiento con conversaciones de pacientes».
    await recordConsent(prisma, { shopId: shopA }, {
      clientId: clientA, purpose: 'training', channel: 'whatsapp',
      granted: true, noticeVersion: 'aviso-v1',
    });

    const d = await canContact(prisma, { shopId: shopA }, clientA, 'training', 'whatsapp');
    expect(d.allowed).toBe(false);
    expect(d.reasonCode).toBe('PURPOSE_DISABLED');
  });
});
