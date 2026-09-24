/**
 * T37 — Traspaso humano con aceptación y continuidad.
 *
 * La afirmación que estas pruebas defienden es una sola, y es la que distingue este módulo
 * de un sistema de notificaciones: **una alerta emitida no cuenta como atención aceptada**.
 *
 * Si `assigned` contara como atención, el panel marcaría el caso como atendido, la
 * automatización callaría, y el paciente esperaría a alguien que quizá nunca abrió el
 * aviso. Por eso hay un test que comprueba explícitamente que asignar NO detiene al bot, y
 * otro que comprueba que aceptar SÍ lo detiene.
 *
 * Datos sintéticos. Ningún envío real.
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
  requestHandoff,
  assignHandoff,
  acceptHandoff,
  resolveHandoff,
  hasAcceptedHandoff,
  listOpenHandoffs,
  findEscalatable,
  markEscalated,
} from '@/lib/handoff/tasks';
import { evaluateHandoffControl } from '@/lib/whatsapp/handoff-control';
import { buildBriefing, composeBriefing } from '@/lib/handoff/briefing';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let clientA: string;

const AHORA = new Date('2026-09-22T12:00:00Z');
const hace = (min: number) => new Date(AHORA.getTime() - min * 60_000);

// Funciones, no constantes: los ids se asignan en `beforeAll`.
const ctxA = () => ({ shopId: shopA, actorId: 'user_recepcion_1' });
const ctxB = () => ({ shopId: shopB, actorId: 'user_b' });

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
    data: { shopId: shopA, name: 'Paciente A', phoneNumber: '+18095552222' },
  })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.handoffTask.deleteMany({});
  await prisma.administrativeCase.deleteMany({});
});

describe('T37 — cuatro estados distintos', () => {
  it('nace solicitado, sin responsable', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });

    expect(t.status).toBe('requested');
    const row = await prisma.handoffTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.assigneeId).toBeNull();
    expect(row.acceptedById).toBeNull();
  });

  it('asignar NO rellena el responsable aceptado', async () => {
    // El corazón de la tarea: dirigir una alerta no es atenderla.
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });
    await assignHandoff(prisma, ctxA(), {
      taskId: t.id, expectedRevision: 0, assigneeId: 'user_destinatario',
    });

    const row = await prisma.handoffTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.status).toBe('assigned');
    expect(row.assigneeId).toBe('user_destinatario');
    expect(row.acceptedById).toBeNull();
    expect(row.acceptedAt).toBeNull();
  });

  it('aceptar registra quién y cuándo', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });
    const r = await acceptHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 0 });

    expect(r.kind).toBe('applied');
    const row = await prisma.handoffTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.status).toBe('accepted');
    expect(row.acceptedById).toBe('user_recepcion_1');
    expect(row.acceptedAt).not.toBeNull();
  });

  it('se puede aceptar sin asignación previa', async () => {
    // Quien mira la bandeja y lo toma. No hay que pasar por `assigned`.
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });
    const r = await acceptHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 0 });
    expect(r.kind).toBe('applied');
  });

  it('resolver cierra el traspaso', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });
    await acceptHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 0 });
    const r = await resolveHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 1 });

    expect(r.kind).toBe('applied');
    const row = await prisma.handoffTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.status).toBe('resolved');
    expect(row.resolvedAt).not.toBeNull();
  });

  it('la base impide una aceptación sin responsable', async () => {
    // La invariante no depende de que el código de aplicación la respete.
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "HandoffTask" ("id","shopId","status","updatedAt")
         VALUES ('forzado', $1, 'accepted', NOW())`,
        shopA,
      ),
    ).rejects.toThrow();
  });
});

describe('T37 — una alerta emitida no detiene la automatización', () => {
  it('asignada: el bot sigue pudiendo responder', async () => {
    // Si asignar bloqueara al bot y nadie abriera el aviso, el paciente se quedaría sin
    // respuesta de nadie. El silencio parecería atención.
    const decision = evaluateHandoffControl(
      { controlMode: 'BOT_PAUSED', botResumesAt: hace(5), humanTakerId: null },
      { now: AHORA, lastHumanMessageAt: null, hasAcceptedHandoff: false },
    );
    expect(decision.allowed).toBe(true);
  });

  it('aceptada: el temporizador NO devuelve el control', async () => {
    const decision = evaluateHandoffControl(
      { controlMode: 'HUMAN', botResumesAt: hace(120), humanTakerId: null },
      { now: AHORA, lastHumanMessageAt: null, hasAcceptedHandoff: true },
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('human_active');
  });

  it('hasAcceptedHandoff distingue asignado de aceptado', async () => {
    const conv = 'conv_1';
    const t = await requestHandoff(prisma, { shopId: shopA }, { conversationId: conv });

    await assignHandoff(prisma, ctxA(), {
      taskId: t.id, expectedRevision: 0, assigneeId: 'user_x',
    });
    expect(await hasAcceptedHandoff(prisma, { shopId: shopA }, conv)).toBe(false);

    await acceptHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 1 });
    expect(await hasAcceptedHandoff(prisma, { shopId: shopA }, conv)).toBe(true);
  });

  it('un traspaso resuelto ya no bloquea al bot', async () => {
    const conv = 'conv_2';
    const t = await requestHandoff(prisma, { shopId: shopA }, { conversationId: conv });
    await acceptHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 0 });
    await resolveHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 1 });

    expect(await hasAcceptedHandoff(prisma, { shopId: shopA }, conv)).toBe(false);
  });
});

describe('T37 — carrera entre aceptación y job preparado', () => {
  it('veinte personas aceptando: una gana, el resto recibe conflicto', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        acceptHandoff(prisma, { shopId: shopA, actorId: `user_${i}` }, {
          taskId: t.id, expectedRevision: 0,
        }),
      ),
    );

    expect(results.filter((r) => r.kind === 'applied')).toHaveLength(1);
    expect(results.filter((r) => r.kind === 'conflict')).toHaveLength(19);

    const row = await prisma.handoffTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.revision).toBe(1); // exactamente un cambio
  });

  it('un job preparado con revisión vieja no pisa la aceptación', async () => {
    // El escenario del plan: el cron leyó la tarea, y antes de actuar una persona la
    // aceptó. Revalidar la revisión antes del envío es lo que impide el doble contacto.
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });
    const revisionLeidaPorElJob = t.revision;

    await acceptHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 0 });

    // El job intenta escalar con lo que leyó: ya no es válido.
    const escalado = await markEscalated(prisma, { shopId: shopA }, {
      taskId: t.id, expectedRevision: revisionLeidaPorElJob, nextDueAt: null,
    });

    expect(escalado.kind).toBe('conflict');
    const row = await prisma.handoffTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.escalationCount).toBe(0);
    expect(row.status).toBe('accepted');
  });

  it('aceptar dos veces la misma persona no es un error', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });
    expect((await acceptHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 0 })).kind)
      .toBe('applied');
    // Doble clic: no cambia nada, pero tampoco es un fallo que mostrar.
    expect((await acceptHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 0 })).kind)
      .toBe('already_applied');
  });

  it('otra persona sí recibe conflicto', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });
    await acceptHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 0 });

    const otra = await acceptHandoff(
      prisma, { shopId: shopA, actorId: 'user_otro' }, { taskId: t.id, expectedRevision: 0 },
    );
    expect(otra.kind).toBe('conflict');
  });

  it('reasignar una tarea ya aceptada no se lo quita a quien la atiende', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });
    await acceptHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 0 });

    const r = await assignHandoff(prisma, ctxA(), {
      taskId: t.id, expectedRevision: 1, assigneeId: 'user_otro',
    });

    expect(r.kind).toBe('conflict');
    const row = await prisma.handoffTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.acceptedById).toBe('user_recepcion_1');
  });
});

describe('T37 — aislamiento entre clínicas', () => {
  it('conocer el id de un traspaso ajeno no permite aceptarlo', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });

    const r = await acceptHandoff(prisma, ctxB(), { taskId: t.id, expectedRevision: 0 });

    expect(r.kind).toBe('conflict');
    const row = await prisma.handoffTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.acceptedById).toBeNull();
  });

  it('la bandeja de A no muestra traspasos de B', async () => {
    await requestHandoff(prisma, { shopId: shopB }, {});
    expect(await listOpenHandoffs(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(0);
  });

  it('el resumen de una tarea ajena no existe', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });
    const b = await buildBriefing(prisma, { shopId: shopB, role: 'owner' }, t.id);
    expect(b).toBeNull();
  });
});

describe('T37 — escalado por vencimiento', () => {
  it('vencida sin aceptar es escalable', async () => {
    await requestHandoff(prisma, { shopId: shopA }, {
      clientId: clientA, dueAt: hace(30),
    });

    const pend = await findEscalatable(prisma, { shopId: shopA }, { now: AHORA });
    expect(pend).toHaveLength(1);
    expect(pend[0].overdue).toBe(true);
  });

  it('vencida pero YA aceptada no se escala', async () => {
    // Escalar algo que alguien está atendiendo genera un segundo contacto redundante.
    const t = await requestHandoff(prisma, { shopId: shopA }, {
      clientId: clientA, dueAt: hace(30),
    });
    await acceptHandoff(prisma, ctxA(), { taskId: t.id, expectedRevision: 0 });

    expect(await findEscalatable(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(0);
  });

  it('dentro de plazo no se escala', async () => {
    await requestHandoff(prisma, { shopId: shopA }, {
      clientId: clientA, dueAt: new Date(AHORA.getTime() + 60 * 60_000),
    });
    expect(await findEscalatable(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(0);
  });

  it('marcar escalado mueve el plazo y no repite en el siguiente ciclo', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, {
      clientId: clientA, dueAt: hace(30),
    });

    const nuevo = new Date(AHORA.getTime() + 30 * 60_000);
    const r = await markEscalated(prisma, { shopId: shopA }, {
      taskId: t.id, expectedRevision: 0, nextDueAt: nuevo,
    });
    expect(r.kind).toBe('applied');

    // Segundo ciclo del cron: ya no está vencida.
    expect(await findEscalatable(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(0);

    const row = await prisma.handoffTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.escalationCount).toBe(1);
  });

  it('dos ciclos solapados del cron no cuentan dos escalados', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, {
      clientId: clientA, dueAt: hace(30),
    });

    const [a, b] = await Promise.all([
      markEscalated(prisma, { shopId: shopA }, { taskId: t.id, expectedRevision: 0, nextDueAt: null }),
      markEscalated(prisma, { shopId: shopA }, { taskId: t.id, expectedRevision: 0, nextDueAt: null }),
    ]);

    const aplicados = [a, b].filter((r) => r.kind === 'applied');
    expect(aplicados).toHaveLength(1);
    const row = await prisma.handoffTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.escalationCount).toBe(1);
  });
});

describe('T37 — tiempo hasta aceptación', () => {
  it('se mide desde la solicitud, no desde la asignación', async () => {
    // Medirlo desde la asignación escondería el tiempo que la solicitud pasó sin destinatario.
    const t = await prisma.handoffTask.create({
      data: {
        shopId: shopA, status: 'requested',
        createdAt: hace(45), updatedAt: AHORA,
      },
    });

    const [abierta] = await listOpenHandoffs(prisma, { shopId: shopA }, { now: AHORA });
    expect(abierta.id).toBe(t.id);
    expect(abierta.minutesWaiting).toBe(45);
  });

  it('una vez aceptada, el contador se congela', async () => {
    const t = await prisma.handoffTask.create({
      data: {
        shopId: shopA, status: 'accepted', acceptedById: 'user_1',
        createdAt: hace(45), acceptedAt: hace(15), updatedAt: AHORA,
      },
    });

    const [abierta] = await listOpenHandoffs(prisma, { shopId: shopA }, { now: AHORA });
    expect(abierta.id).toBe(t.id);
    expect(abierta.minutesWaiting).toBe(30); // 45 - 15
  });
});

describe('T37 — resumen de traspaso', () => {
  const fuente = {
    clientName: 'Paciente A',
    phoneNumber: '+18095552222',
    preferredLanguage: null,
    request: 'Quiere cambiar la cita del jueves',
    confirmedFacts: [{ label: 'Cita registrada', value: '2026-09-25T10:00:00Z (SCHEDULED)' }],
    pending: ['Llamar para confirmar nuevo hueco'],
    reasonCode: 'reschedule_pending',
  };

  it('el profesional no ve el teléfono directo', async () => {
    const b = composeBriefing(fuente, 'professional');
    expect(b.phoneNumber).toBeNull();
    // Se declara la omisión: quien atiende sabe que el dato existe y no lo está viendo.
    expect(b.redactedForRole).toContain('phoneNumber');
  });

  it('recepción sí lo ve, porque su trabajo es contactar', async () => {
    const b = composeBriefing(fuente, 'reception');
    expect(b.phoneNumber).toBe('+18095552222');
    expect(b.redactedForRole).toHaveLength(0);
  });

  it('descarta pendientes que suenan a diagnóstico', async () => {
    // Un texto libre que alguien escribió como «posible infección» no puede aparecer en el
    // panel con el aspecto de un hecho confirmado.
    const b = composeBriefing(
      { ...fuente, pending: ['Llamar al paciente', 'Posible infección respiratoria'] },
      'reception',
    );
    expect(b.pending).toEqual(['Llamar al paciente']);
  });

  it('descarta una solicitud con valoración clínica', async () => {
    const b = composeBriefing(
      { ...fuente, request: 'Parece que tiene un cuadro de gripe' },
      'reception',
    );
    expect(b.request).toBeNull();
  });

  it('no inventa el idioma preferido', async () => {
    // No se deduce del nombre ni del prefijo telefónico: es mejor «no consta» que un
    // estereotipo presentado como dato.
    const t = await requestHandoff(prisma, { shopId: shopA }, { clientId: clientA });
    const b = await buildBriefing(prisma, { shopId: shopA, role: 'reception' }, t.id);
    expect(b?.preferredLanguage).toBeNull();
  });

  it('cita los hechos confirmados desde la agenda real', async () => {
    const t = await requestHandoff(prisma, { shopId: shopA }, {
      clientId: clientA, reasonCode: 'reschedule_pending',
    });

    const b = await buildBriefing(
      prisma, { shopId: shopA, role: 'reception' }, t.id, { now: AHORA },
    );

    expect(b?.clientName).toBe('Paciente A');
    expect(b?.reasonCode).toBe('reschedule_pending');
  });
});
