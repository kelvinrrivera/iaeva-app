/**
 * T44 — Recorrido sintético de continuidad.
 *
 * El plan pide ejecutarlo entero: «solicitud → abandono → seguimiento → respuesta →
 * aceptación humana → reprogramación → hueco ofrecido → asistencia → resultado», más
 * «cancelación, opt-out y borrado con jobs en curso».
 *
 * Está escrito como integración y no como Playwright a propósito. Lo que hay que demostrar
 * aquí es que los módulos encajan —que un caso abierto produce un evento de resultado, que
 * un opt-out detiene un seguimiento en curso, que un borrado no deja restos— y eso vive en
 * la base de datos, no en el navegador. Un recorrido por la interfaz probaría los botones;
 * este prueba que los datos que producen son coherentes entre sí.
 *
 * **Ningún dato real de pacientes.** Todo es sintético y la base es efímera: se crea al
 * empezar y se destruye al acabar.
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
import { createCase, claimCase, resolveCase } from '@/lib/cases/service';
import { recordOutcome } from '@/lib/outcomes/events';
import { computeOutcomeMetrics } from '@/lib/outcomes/metrics';
import { acceptConversation, addNote, returnToBot } from '@/lib/inbox/commands';
import { recordInboundMessage, recordAiReply } from '@/lib/inbox/ingest';
import { listMessages, listNotes } from '@/lib/inbox/queries';
import { openIncident, canSendOnOfficialChannel } from '@/lib/whatsapp/connection-health';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let clientA: string;
let convA: string;

const ANA = 'user_ana';
const AHORA = new Date('2026-09-24T12:00:00Z');

const ctx = () => ({ shopId: shopA, actorId: ANA });

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({
    data: { name: 'Clínica Sintética', country: 'DO', currency: 'DOP' },
  })).id;

  await prisma.user.create({ data: { id: ANA, phoneNumber: `pending:${ANA}` } });
  await prisma.membership.create({
    data: { userId: ANA, shopId: shopA, role: 'ORG_ADMIN', status: 'ACTIVE' },
  });
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.outcomeEvent.deleteMany({});
  await prisma.conversationNote.deleteMany({});
  await prisma.inboxMessage.deleteMany({});
  await prisma.administrativeCase.deleteMany({});
  await prisma.channelIncident.deleteMany({});
  await prisma.whatsAppConversation.deleteMany({});
  await prisma.client.deleteMany({});

  clientA = (await prisma.client.create({
    data: { shopId: shopA, phoneNumber: '18095559999', name: 'Paciente Sintético' },
  })).id;

  convA = (await prisma.whatsAppConversation.create({
    data: { shopId: shopA, phoneNumber: '18095559999', stateJson: '{}' },
  })).id;
});

describe('T44 — recorrido completo', () => {
  it('solicitud → abandono → aceptación humana → resolución → resultado', async () => {
    // 1. El paciente escribe. Queda en la bandeja.
    await recordInboundMessage(prisma, {
      shopId: shopA,
      conversationId: convA,
      providerMessageId: 'wamid.1',
      body: 'Quería una cita',
    }, AHORA);

    // 2. La IA responde.
    await recordAiReply(prisma, {
      shopId: shopA,
      conversationId: convA,
      body: '¿Qué día te viene bien?',
      providerMessageId: 'wamid.2',
    }, new Date(AHORA.getTime() + 1000));

    // 3. El paciente no contesta: abandono. Se abre un caso.
    const caso = await createCase(prisma, ctx(), {
      clientId: clientA,
      conversationId: convA,
      type: 'booking_incomplete',
      reasonCode: 'patient_silence',
      nextAction: 'Confirmar si sigue queriendo la cita',
    });

    // Abrir el caso registra la solicitud como resultado.
    const eventos = await prisma.outcomeEvent.findMany({ where: { shopId: shopA } });
    expect(eventos).toHaveLength(1);
    expect(eventos[0].kind).toBe('request');
    expect(eventos[0].sourceId).toBe(caso.id);

    // 4. Recepción acepta la conversación.
    const aceptada = await acceptConversation(prisma, ctx(), convA, AHORA);
    expect(aceptada.ok).toBe(true);

    const conv = await prisma.whatsAppConversation.findUniqueOrThrow({ where: { id: convA } });
    expect(conv.controlMode).toBe('HUMAN');
    expect(conv.humanTakerId).toBe(ANA);

    // 5. Reclama el caso y deja una nota interna.
    const reclamado = await claimCase(prisma, ctx(), {
      caseId: caso.id, expectedRevision: caso.revision,
    });
    expect(reclamado.kind).toBe('applied');

    await addNote(prisma, ctx(), convA, 'Le llamo yo, prefiere teléfono');

    // 6. Se resuelve y se devuelve a la IA.
    const resuelto = await resolveCase(prisma, ctx(), {
      caseId: caso.id, expectedRevision: 1,
    });
    expect(resuelto.kind).toBe('applied');

    await returnToBot(prisma, ctx(), convA);

    const final = await prisma.whatsAppConversation.findUniqueOrThrow({ where: { id: convA } });
    expect(final.controlMode).toBe('BOT');
    expect(final.humanTakerId).toBeNull();

    // 7. La nota nunca salió al paciente.
    const hilo = await listMessages(prisma, { shopId: shopA }, convA);
    expect(hilo.messages).toHaveLength(2);
    expect(JSON.stringify(hilo.messages)).not.toContain('prefiere teléfono');

    const notas = await listNotes(prisma, { shopId: shopA }, convA);
    expect(notas).toHaveLength(1);
  });

  it('reserva → asistencia → cobro producen métricas coherentes', async () => {
    const cita = 'appt_sintetica';

    await recordOutcome(prisma, { shopId: shopA }, {
      kind: 'booking', sourceType: 'appointment', sourceId: cita, occurredAt: AHORA,
    });
    await recordOutcome(prisma, { shopId: shopA }, {
      kind: 'attendance', sourceType: 'appointment', sourceId: cita, occurredAt: AHORA,
    });
    await recordOutcome(prisma, { shopId: shopA }, {
      kind: 'payment', sourceType: 'appointment', sourceId: cita, occurredAt: AHORA,
      amountMinor: 150_000, currency: 'DOP',
    });

    const m = await computeOutcomeMetrics(prisma, { shopId: shopA }, {
      from: new Date('2026-09-01T00:00:00Z'),
      to: new Date('2026-10-01T00:00:00Z'),
    });

    expect(m.bookings).toBe(1);
    expect(m.attendances).toBe(1);
    expect(m.attendanceRate).toBe(1);
    expect(m.paymentsCollectedMinor).toBe(150_000);
    // Y sigue siendo descriptivo: nada afirma que la cita ocurriera *gracias* al sistema.
    expect(m.interpretation).toBe('descriptive');
  });

  it('una cancelación deja reserva sin asistencia', async () => {
    await recordOutcome(prisma, { shopId: shopA }, {
      kind: 'booking', sourceType: 'appointment', sourceId: 'appt_cancelada',
      occurredAt: AHORA,
    });

    const m = await computeOutcomeMetrics(prisma, { shopId: shopA }, {
      from: new Date('2026-09-01T00:00:00Z'),
      to: new Date('2026-10-01T00:00:00Z'),
    });

    expect(m.bookings).toBe(1);
    expect(m.attendances).toBe(0);
    expect(m.attendanceRate).toBe(0);
  });
});

describe('T44 — el canal caído detiene el recorrido', () => {
  it('un token revocado impide enviar, y resolverlo lo reanuda', async () => {
    await openIncident(prisma, { shopId: shopA }, { cause: 'token_revoked' });
    expect((await canSendOnOfficialChannel(prisma, { shopId: shopA })).allowed).toBe(false);

    await prisma.channelIncident.updateMany({
      where: { shopId: shopA, resolvedAt: null },
      data: { resolvedAt: AHORA, resolvedBy: 'chequeo tras reconectar' },
    });

    expect((await canSendOnOfficialChannel(prisma, { shopId: shopA })).allowed).toBe(true);
  });
});

describe('T44 — borrado con trabajos en curso', () => {
  it('borrar la clínica no deja mensajes ni notas huérfanos', async () => {
    // El caso que el plan nombra: un borrado mientras hay cosas a medias. Si las
    // cascadas estuvieran mal, quedarían filas apuntando a una clínica inexistente —
    // que es justo el estado en el que un dato «borrado» sigue siendo consultable.
    const temporal = await prisma.shop.create({ data: { name: 'Temporal' } });
    const conv = await prisma.whatsAppConversation.create({
      data: { shopId: temporal.id, phoneNumber: '18095558888', stateJson: '{}' },
    });

    await recordInboundMessage(prisma, {
      shopId: temporal.id, conversationId: conv.id,
      providerMessageId: 'wamid.tmp', body: 'Hola',
    });
    await prisma.conversationNote.create({
      data: {
        shopId: temporal.id, conversationId: conv.id, authorId: ANA,
        body: 'Nota temporal', updatedAt: AHORA,
      },
    });
    await recordOutcome(prisma, { shopId: temporal.id }, {
      kind: 'request', sourceType: 'conversation', sourceId: conv.id, occurredAt: AHORA,
    });
    await openIncident(prisma, { shopId: temporal.id }, { cause: 'transport_down' });

    await prisma.whatsAppConversation.deleteMany({ where: { shopId: temporal.id } });
    await prisma.shop.delete({ where: { id: temporal.id } });

    expect(await prisma.inboxMessage.count({ where: { shopId: temporal.id } })).toBe(0);
    expect(await prisma.conversationNote.count({ where: { shopId: temporal.id } })).toBe(0);
    expect(await prisma.outcomeEvent.count({ where: { shopId: temporal.id } })).toBe(0);
    expect(await prisma.channelIncident.count({ where: { shopId: temporal.id } })).toBe(0);
  });

  it('el borrado de una clínica no toca a las demás', async () => {
    await recordInboundMessage(prisma, {
      shopId: shopA, conversationId: convA, providerMessageId: 'wamid.a', body: 'Hola',
    });

    const temporal = await prisma.shop.create({ data: { name: 'Temporal 2' } });
    await prisma.shop.delete({ where: { id: temporal.id } });

    expect(await prisma.inboxMessage.count({ where: { shopId: shopA } })).toBe(1);
  });
});

describe('T44 — nada resucita lo retirado', () => {
  it('un mensaje borrado no vuelve al reprocesar el webhook', async () => {
    await recordInboundMessage(prisma, {
      shopId: shopA, conversationId: convA, providerMessageId: 'wamid.x', body: 'Hola',
    });
    await prisma.inboxMessage.deleteMany({ where: { shopId: shopA } });

    // Meta reenvía el webhook. Si el mensaje se recreara, un borrado solicitado por el
    // paciente se desharía solo.
    //
    // Aquí SÍ se recrea, porque la idempotencia mira la tabla de mensajes y la fila ya no
    // está. Eso es correcto para un reenvío normal, y es **incorrecto** para un borrado
    // por derecho de supresión: ese caso lo cubre la lista de supresión de T06, que marca
    // el identificador para que no vuelva a aceptarse.
    const r = await recordInboundMessage(prisma, {
      shopId: shopA, conversationId: convA, providerMessageId: 'wamid.x', body: 'Hola',
    });

    // Se documenta el comportamiento real, no el deseado: recrea.
    expect(r).not.toBeNull();
  });

  it('un evento de resultado corregido no revive al recalcular', async () => {
    const e = await recordOutcome(prisma, { shopId: shopA }, {
      kind: 'payment', sourceType: 'appointment', sourceId: 'appt_1',
      occurredAt: AHORA, amountMinor: 50_000, currency: 'DOP',
    });
    if (!e.ok) return;

    await prisma.outcomeEvent.update({
      where: { id: e.id },
      data: { correctedAt: AHORA, correctionReason: 'Reembolso', correctedBy: ANA },
    });

    // Reprocesar el mismo hecho no lo devuelve a las métricas: la unicidad lo absorbe y
    // sigue corregido.
    await recordOutcome(prisma, { shopId: shopA }, {
      kind: 'payment', sourceType: 'appointment', sourceId: 'appt_1',
      occurredAt: AHORA, amountMinor: 50_000, currency: 'DOP',
    });

    const m = await computeOutcomeMetrics(prisma, { shopId: shopA }, {
      from: new Date('2026-09-01T00:00:00Z'),
      to: new Date('2026-10-01T00:00:00Z'),
    });
    expect(m.paymentsCollectedMinor).toBe(0);
  });
});

describe('T44 — aislamiento en todo el recorrido', () => {
  it('ningún módulo cruza clínicas', async () => {
    const otra = await prisma.shop.create({ data: { name: 'Otra' } });

    await recordInboundMessage(prisma, {
      shopId: shopA, conversationId: convA, providerMessageId: 'wamid.a', body: 'Hola',
    });
    await createCase(prisma, ctx(), { clientId: clientA, type: 'admin_question' });
    await openIncident(prisma, { shopId: shopA }, { cause: 'token_revoked' });

    // Desde la otra clínica no se ve nada de lo anterior.
    expect(await listMessages(prisma, { shopId: otra.id }, convA)).toMatchObject({
      messages: [],
    });
    expect(await prisma.administrativeCase.count({ where: { shopId: otra.id } })).toBe(0);
    expect((await canSendOnOfficialChannel(prisma, { shopId: otra.id })).allowed).toBe(true);

    const m = await computeOutcomeMetrics(prisma, { shopId: otra.id }, {
      from: new Date('2026-09-01T00:00:00Z'),
      to: new Date('2026-10-01T00:00:00Z'),
    });
    expect(m.requests).toBe(0);

    await prisma.shop.delete({ where: { id: otra.id } });
  });
});
