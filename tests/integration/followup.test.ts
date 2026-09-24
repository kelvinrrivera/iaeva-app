/**
 * T38 — Seguimientos administrativos: worker y persistencia.
 *
 * Los unitarios cubren las reglas (`tests/unit/followup-evaluate.test.ts`). Aquí se
 * verifica lo que solo se puede comprobar contra una base real:
 *
 *  - la **relectura tras reclamar el job**: el estado de hace 48 horas no decide;
 *  - **jobs repetidos, caducados y fuera de orden**, que el plan exige probar;
 *  - que una respuesta sobre **otro caso** no cierre toda la gestión del paciente;
 *  - que los límites de staging estén también en la base, no solo en el código.
 *
 * Ningún envío real: el worker encola en la outbox y ahí se queda.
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
  enrollInFollowup,
  stopFollowup,
  stopFollowupsForCase,
  stopAllForClient,
} from '@/lib/followup/enroll';
import { processDueFollowups, type WorkerDeps } from '@/lib/followup/worker';
import { getJourneyVersion } from '@/lib/followup/types';
import { createCase } from '@/lib/cases/service';
import { requestHandoff, acceptHandoff } from '@/lib/handoff/tasks';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let clientA: string;

const AHORA = new Date('2026-09-22T12:00:00Z');
const horas = (n: number) => n * 3_600_000;
const hace = (h: number) => new Date(AHORA.getTime() - horas(h));

const v = getJourneyVersion('booking_incomplete');

/** Dependencias del worker con todo permitido: el caso base. */
const deps = (over: Partial<WorkerDeps> = {}): WorkerDeps => ({
  now: AHORA,
  withinAllowedHours: () => true,
  marketAllowed: () => true,
  resolveRecipient: () => '+18095553333',
  ...over,
});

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
    data: { shopId: shopA, name: 'Paciente A', phoneNumber: '+18095553333' },
  })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.followupEnrollment.deleteMany({});
  await prisma.outboxMessage.deleteMany({});
  await prisma.handoffTask.deleteMany({});
  await prisma.administrativeCase.deleteMany({});
  await prisma.chatHistory.deleteMany({});
});

/** Abre un caso y lo inscribe, que es el camino real. */
async function inscribir(opts: {
  journey?: 'booking_incomplete' | 'reschedule_pending' | 'no_show_followup';
  createdAt?: Date;
  appointmentId?: string | null;
} = {}) {
  const c = await createCase(prisma, { shopId: shopA, actorId: 'sistema' }, {
    clientId: clientA,
    type: opts.journey ?? 'booking_incomplete',
    appointmentId: opts.appointmentId ?? null,
  });

  const e = await enrollInFollowup(prisma, { shopId: shopA }, {
    caseId: c.id,
    clientId: clientA,
    journey: opts.journey ?? 'booking_incomplete',
    now: opts.createdAt ?? hace(10),
  });

  // La inscripción nace con `nextContactAt` en el futuro respecto de su `now`; para las
  // pruebas del worker se adelanta a vencida salvo que el caso diga lo contrario.
  if (!opts.createdAt) {
    await prisma.followupEnrollment.update({
      where: { id: e.id },
      data: { nextContactAt: hace(1) },
    });
  }

  return { caseId: c.id, enrollmentId: e.id };
}

describe('T38 — inscripción versionada', () => {
  it('congela la versión de reglas al nacer', async () => {
    const { enrollmentId } = await inscribir();
    const row = await prisma.followupEnrollment.findUniqueOrThrow({
      where: { id: enrollmentId },
    });
    expect(row.journeyVersion).toBe(v.version);
  });

  it('inscribir dos veces el mismo caso no duplica', async () => {
    const c = await createCase(prisma, { shopId: shopA, actorId: 's' }, {
      clientId: clientA, type: 'booking_incomplete',
    });

    const a = await enrollInFollowup(prisma, { shopId: shopA }, {
      caseId: c.id, clientId: clientA, journey: 'booking_incomplete', now: AHORA,
    });
    const b = await enrollInFollowup(prisma, { shopId: shopA }, {
      caseId: c.id, clientId: clientA, journey: 'booking_incomplete', now: AHORA,
    });

    expect(b.duplicate).toBe(true);
    expect(b.id).toBe(a.id);
    expect(await prisma.followupEnrollment.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('dos webhooks simultáneos producen una sola inscripción', async () => {
    // La unicidad vive en la base, no en un findFirst previo: entre leer y escribir caben
    // dos peticiones.
    const c = await createCase(prisma, { shopId: shopA, actorId: 's' }, {
      clientId: clientA, type: 'booking_incomplete',
    });

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        enrollInFollowup(prisma, { shopId: shopA }, {
          caseId: c.id, clientId: clientA, journey: 'booking_incomplete', now: AHORA,
        }),
      ),
    );

    const ids = new Set(results.map((r) => r.id));
    expect(ids.size).toBe(1);
    expect(await prisma.followupEnrollment.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('el mismo caso puede estar en dos recorridos distintos', async () => {
    const c = await createCase(prisma, { shopId: shopA, actorId: 's' }, {
      clientId: clientA, type: 'booking_incomplete',
    });

    await enrollInFollowup(prisma, { shopId: shopA }, {
      caseId: c.id, journey: 'booking_incomplete', now: AHORA,
    });
    await enrollInFollowup(prisma, { shopId: shopA }, {
      caseId: c.id, journey: 'reschedule_pending', now: AHORA,
    });

    expect(await prisma.followupEnrollment.count({ where: { shopId: shopA } })).toBe(2);
  });
});

describe('T38 — el worker encola, no envía', () => {
  it('un contacto vencido produce un mensaje en la outbox', async () => {
    await inscribir();

    const r = await processDueFollowups(prisma, { shopId: shopA }, deps());

    expect(r.enqueued).toBe(1);
    const msgs = await prisma.outboxMessage.findMany({ where: { shopId: shopA } });
    expect(msgs).toHaveLength(1);
    // Encolado, no enviado: la entrega la confirma el webhook de estado, no este worker.
    expect(msgs[0].status).toBe('pending');
  });

  it('el mensaje lleva la versión del recorrido', async () => {
    await inscribir();
    await processDueFollowups(prisma, { shopId: shopA }, deps());

    const msg = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    const payload = msg.payload as Record<string, unknown>;
    expect(payload.journeyVersion).toBe(v.version);
    expect(payload.templateKey).toBe(v.templateKey);
  });

  it('la finalidad es servicio, nunca marketing', async () => {
    await inscribir();
    await processDueFollowups(prisma, { shopId: shopA }, deps());

    const msg = await prisma.outboxMessage.findFirstOrThrow({ where: { shopId: shopA } });
    expect(msg.purpose).toBe('service');
  });
});

describe('T38 — jobs repetidos, caducados y fuera de orden', () => {
  it('dos ciclos seguidos no envían dos mensajes', async () => {
    await inscribir();

    await processDueFollowups(prisma, { shopId: shopA }, deps());
    const segundo = await processDueFollowups(prisma, { shopId: shopA }, deps());

    // Tras el primer envío, `nextContactAt` salta 48 horas: el segundo ciclo no lo ve.
    expect(segundo.enqueued).toBe(0);
    expect(await prisma.outboxMessage.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('dos workers solapados producen un solo contacto', async () => {
    await inscribir();

    const [a, b] = await Promise.all([
      processDueFollowups(prisma, { shopId: shopA }, deps()),
      processDueFollowups(prisma, { shopId: shopA }, deps()),
    ]);

    expect(a.enqueued + b.enqueued).toBe(1);
    expect(await prisma.outboxMessage.count({ where: { shopId: shopA } })).toBe(1);

    const row = await prisma.followupEnrollment.findFirstOrThrow({
      where: { shopId: shopA },
    });
    expect(row.contactsSent).toBe(1);
  });

  it('un job caducado no envía si el caso se cerró mientras esperaba', async () => {
    // El escenario central de la relectura: el job se programó hace 48 horas y el mundo
    // cambió.
    const { caseId } = await inscribir();

    await prisma.administrativeCase.updateMany({
      where: { id: caseId }, data: { status: 'resolved' },
    });

    const r = await processDueFollowups(prisma, { shopId: shopA }, deps());

    expect(r.enqueued).toBe(0);
    expect(r.stopped).toBe(1);
    expect(await prisma.outboxMessage.count({ where: { shopId: shopA } })).toBe(0);

    const row = await prisma.followupEnrollment.findFirstOrThrow({
      where: { shopId: shopA },
    });
    expect(row.stopReason).toBe('case_resolved');
  });

  it('respeta las 48 horas entre contactos', async () => {
    const { enrollmentId } = await inscribir();
    await processDueFollowups(prisma, { shopId: shopA }, deps());

    // Un ciclo 47 horas después: todavía no toca.
    const r = await processDueFollowups(prisma, { shopId: shopA }, deps({
      now: new Date(AHORA.getTime() + horas(47)),
    }));
    expect(r.enqueued).toBe(0);

    const row = await prisma.followupEnrollment.findUniqueOrThrow({
      where: { id: enrollmentId },
    });
    expect(row.contactsSent).toBe(1);
  });

  it('nunca supera dos contactos', async () => {
    await inscribir();

    // Tres ciclos separados 48 horas: solo caben dos contactos.
    await processDueFollowups(prisma, { shopId: shopA }, deps());
    await processDueFollowups(prisma, { shopId: shopA }, deps({
      now: new Date(AHORA.getTime() + horas(48)),
    }));
    await processDueFollowups(prisma, { shopId: shopA }, deps({
      now: new Date(AHORA.getTime() + horas(96)),
    }));

    expect(await prisma.outboxMessage.count({ where: { shopId: shopA } })).toBe(2);
    const row = await prisma.followupEnrollment.findFirstOrThrow({
      where: { shopId: shopA },
    });
    expect(row.contactsSent).toBe(2);
    expect(row.status).toBe('stopped');
    expect(row.stopReason).toBe('max_contacts_reached');
  });

  it('la base impide un tercer contacto aunque el código lo intentara', async () => {
    const { enrollmentId } = await inscribir();
    await expect(
      prisma.followupEnrollment.update({
        where: { id: enrollmentId },
        data: { contactsSent: 3 },
      }),
    ).rejects.toThrow();
  });
});

describe('T38 — worker caído a mitad', () => {
  it('una inscripción con contacto contado y sin mensaje no se reenvía antes de tiempo', async () => {
    // Simula la caída entre encolar y contar: la fila quedó con el contacto contado.
    const { enrollmentId } = await inscribir();
    await prisma.followupEnrollment.update({
      where: { id: enrollmentId },
      data: { contactsSent: 1, lastContactAt: hace(2), nextContactAt: hace(1) },
    });

    const r = await processDueFollowups(prisma, { shopId: shopA }, deps());

    // Solo han pasado 2 horas del contacto anterior: espera.
    expect(r.enqueued).toBe(0);
    expect(r.waiting).toBe(1);
  });

  it('contactos contados sin fecha: espera en vez de enviar (DEF-023)', async () => {
    const { enrollmentId } = await inscribir();
    await prisma.followupEnrollment.update({
      where: { id: enrollmentId },
      data: { contactsSent: 1, lastContactAt: null, nextContactAt: hace(1) },
    });

    const r = await processDueFollowups(prisma, { shopId: shopA }, deps());
    expect(r.enqueued).toBe(0);
    expect(await prisma.outboxMessage.count({ where: { shopId: shopA } })).toBe(0);
  });
});

describe('T38 — una respuesta sobre otro caso no cierra toda la gestión', () => {
  it('detener un caso deja vivo el otro', async () => {
    const c1 = await createCase(prisma, { shopId: shopA, actorId: 's' }, {
      clientId: clientA, type: 'booking_incomplete',
    });
    const c2 = await createCase(prisma, { shopId: shopA, actorId: 's' }, {
      clientId: clientA, type: 'reschedule_pending',
    });

    await enrollInFollowup(prisma, { shopId: shopA }, {
      caseId: c1.id, clientId: clientA, journey: 'booking_incomplete', now: AHORA,
    });
    await enrollInFollowup(prisma, { shopId: shopA }, {
      caseId: c2.id, clientId: clientA, journey: 'reschedule_pending', now: AHORA,
    });

    const { stopped } = await stopFollowupsForCase(
      prisma, { shopId: shopA }, c1.id, 'client_replied',
    );

    expect(stopped).toBe(1);
    const vivos = await prisma.followupEnrollment.findMany({
      where: { shopId: shopA, status: 'active' },
    });
    expect(vivos).toHaveLength(1);
    expect(vivos[0].caseId).toBe(c2.id);
  });

  it('la revocación del permiso sí detiene todo, porque es del paciente entero', async () => {
    const c1 = await createCase(prisma, { shopId: shopA, actorId: 's' }, {
      clientId: clientA, type: 'booking_incomplete',
    });
    const c2 = await createCase(prisma, { shopId: shopA, actorId: 's' }, {
      clientId: clientA, type: 'reschedule_pending',
    });
    await enrollInFollowup(prisma, { shopId: shopA }, {
      caseId: c1.id, clientId: clientA, journey: 'booking_incomplete', now: AHORA,
    });
    await enrollInFollowup(prisma, { shopId: shopA }, {
      caseId: c2.id, clientId: clientA, journey: 'reschedule_pending', now: AHORA,
    });

    const { stopped } = await stopAllForClient(
      prisma, { shopId: shopA }, clientA, 'consent_revoked',
    );

    expect(stopped).toBe(2);
    expect(await prisma.followupEnrollment.count({
      where: { shopId: shopA, status: 'active' },
    })).toBe(0);
  });
});

describe('T38 — parada por gestión humana', () => {
  it('un traspaso aceptado detiene el seguimiento', async () => {
    // Dos voces sobre lo mismo se contradicen. Si alguien lo atiende, el automatismo calla.
    const c = await createCase(prisma, { shopId: shopA, actorId: 's' }, {
      clientId: clientA, type: 'booking_incomplete', conversationId: 'conv_f1',
    });
    const e = await enrollInFollowup(prisma, { shopId: shopA }, {
      caseId: c.id, clientId: clientA, conversationId: 'conv_f1',
      journey: 'booking_incomplete', now: hace(10),
    });
    await prisma.followupEnrollment.update({
      where: { id: e.id }, data: { nextContactAt: hace(1) },
    });

    const t = await requestHandoff(prisma, { shopId: shopA }, { conversationId: 'conv_f1' });
    await acceptHandoff(prisma, { shopId: shopA, actorId: 'user_1' }, {
      taskId: t.id, expectedRevision: 0,
    });

    const r = await processDueFollowups(prisma, { shopId: shopA }, deps());

    expect(r.enqueued).toBe(0);
    expect(r.stopped).toBe(1);
    const row = await prisma.followupEnrollment.findUniqueOrThrow({ where: { id: e.id } });
    expect(row.stopReason).toBe('handoff_accepted');
  });
});

describe('T38 — condiciones del entorno', () => {
  it('fuera de horario espera, no cancela', async () => {
    await inscribir();

    const r = await processDueFollowups(prisma, { shopId: shopA }, deps({
      withinAllowedHours: () => false,
    }));

    expect(r.enqueued).toBe(0);
    expect(r.waiting).toBe(1);
    // Sigue activa: la gestión no se pierde por haber llegado la hora de noche.
    const row = await prisma.followupEnrollment.findFirstOrThrow({ where: { shopId: shopA } });
    expect(row.status).toBe('active');
  });

  it('mercado bloqueado detiene el seguimiento', async () => {
    await inscribir();
    const r = await processDueFollowups(prisma, { shopId: shopA }, deps({
      marketAllowed: () => false,
    }));

    expect(r.stopped).toBe(1);
    const row = await prisma.followupEnrollment.findFirstOrThrow({ where: { shopId: shopA } });
    expect(row.stopReason).toBe('market_blocked');
  });

  it('sin destinatario seguro: falla y no envía', async () => {
    // «Pausar y derivar si no se puede asociar con seguridad.» Un destinatario dudoso
    // puede llevar datos de salud a otra persona.
    await inscribir();
    const r = await processDueFollowups(prisma, { shopId: shopA }, deps({
      resolveRecipient: () => null,
    }));

    expect(r.failed).toBe(1);
    expect(await prisma.outboxMessage.count({ where: { shopId: shopA } })).toBe(0);
    const row = await prisma.followupEnrollment.findFirstOrThrow({ where: { shopId: shopA } });
    expect(row.status).toBe('failed');
  });

  it('el paciente borrado detiene el seguimiento', async () => {
    const c = await createCase(prisma, { shopId: shopA, actorId: 's' }, {
      clientId: null, type: 'booking_incomplete',
    });
    const e = await enrollInFollowup(prisma, { shopId: shopA }, {
      caseId: c.id, clientId: 'cliente_inexistente',
      journey: 'booking_incomplete', now: hace(10),
    });
    await prisma.followupEnrollment.update({
      where: { id: e.id }, data: { nextContactAt: hace(1) },
    });

    const r = await processDueFollowups(prisma, { shopId: shopA }, deps());

    expect(r.stopped).toBe(1);
    const row = await prisma.followupEnrollment.findUniqueOrThrow({ where: { id: e.id } });
    expect(row.stopReason).toBe('data_erased');
  });
});

describe('T38 — aislamiento entre clínicas', () => {
  it('el worker de A no toca inscripciones de B', async () => {
    const cB = await createCase(prisma, { shopId: shopB, actorId: 's' }, {
      type: 'booking_incomplete',
    });
    const eB = await enrollInFollowup(prisma, { shopId: shopB }, {
      caseId: cB.id, journey: 'booking_incomplete', now: hace(10),
    });
    await prisma.followupEnrollment.update({
      where: { id: eB.id }, data: { nextContactAt: hace(1) },
    });

    const r = await processDueFollowups(prisma, { shopId: shopA }, deps());

    expect(r.examined).toBe(0);
    const row = await prisma.followupEnrollment.findUniqueOrThrow({ where: { id: eB.id } });
    expect(row.status).toBe('active');
    expect(row.contactsSent).toBe(0);
  });

  it('detener con el tenant equivocado no hace nada', async () => {
    const { enrollmentId } = await inscribir();

    const { stopped } = await stopFollowup(
      prisma, { shopId: shopB }, { enrollmentId }, 'client_replied',
    );

    expect(stopped).toBe(false);
    const row = await prisma.followupEnrollment.findUniqueOrThrow({
      where: { id: enrollmentId },
    });
    expect(row.status).toBe('active');
  });
});

describe('T38 — parada por respuesta del paciente', () => {
  it('un mensaje del paciente tras la inscripción detiene el seguimiento', async () => {
    const { enrollmentId } = await inscribir();

    await prisma.chatHistory.create({
      data: {
        shopId: shopA, clientId: clientA, role: 'user',
        content: 'Ya reservé, gracias', phoneNumber: '+18095553333',
        createdAt: hace(2),
      },
    });

    const r = await processDueFollowups(prisma, { shopId: shopA }, deps());

    expect(r.enqueued).toBe(0);
    expect(r.stopped).toBe(1);
    const row = await prisma.followupEnrollment.findUniqueOrThrow({
      where: { id: enrollmentId },
    });
    expect(row.stopReason).toBe('client_replied');
  });

  it('un mensaje del asistente no cuenta como respuesta del paciente', async () => {
    await inscribir();

    await prisma.chatHistory.create({
      data: {
        shopId: shopA, clientId: clientA, role: 'assistant',
        content: '¿Te ayudo con la cita?', phoneNumber: '+18095553333',
        createdAt: hace(2),
      },
    });

    const r = await processDueFollowups(prisma, { shopId: shopA }, deps());
    expect(r.enqueued).toBe(1);
  });

  it('un mensaje anterior a la inscripción no la detiene', async () => {
    // Si contara cualquier mensaje histórico, ningún seguimiento saldría nunca.
    await inscribir();

    await prisma.chatHistory.create({
      data: {
        shopId: shopA, clientId: clientA, role: 'user',
        content: 'Hola', phoneNumber: '+18095553333',
        createdAt: hace(50),
      },
    });

    const r = await processDueFollowups(prisma, { shopId: shopA }, deps());
    expect(r.enqueued).toBe(1);
  });
});
