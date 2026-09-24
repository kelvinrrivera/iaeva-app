/**
 * T23 / AI-04 — Continuidad del traspaso humano (DEF-020).
 *
 * `shouldBotRespond` cedía el control al bot en cuanto `botResumesAt` vencía:
 *
 *     if (conv?.controlMode === 'HUMAN') {
 *       const expired = conv.botResumesAt && conv.botResumesAt < new Date();
 *       if (!expired) return { allowed: false, reason: 'human_control' };
 *     }
 *     // expirado → sigue adelante y el bot responde
 *
 * Es decir: un **temporizador** podía devolver el control mientras una recepcionista
 * seguía escribiendo. El plan lo prohíbe en T37: «impedir que un temporizador devuelva
 * control mientras existe una gestión humana activa. Devolución explícita, autorizada y
 * auditada».
 *
 * El escenario real: alguien toma la conversación, atiende un caso que lleva un rato, y a
 * los 30 minutos el bot vuelve a intervenir en mitad del diálogo — contradiciendo o
 * duplicando lo que la persona acaba de decir.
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
import { evaluateHandoffControl } from '@/lib/whatsapp/handoff-control';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopId: string;

const AHORA = new Date('2026-09-22T12:00:00Z');
const hace = (min: number) => new Date(AHORA.getTime() - min * 60_000);
const dentroDe = (min: number) => new Date(AHORA.getTime() + min * 60_000);

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));
  shopId = (await prisma.shop.create({ data: { name: 'Clínica Handoff' } })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.whatsAppConversation.deleteMany({});
});

async function conversation(data: {
  controlMode: string;
  botResumesAt?: Date | null;
  humanTakerId?: string | null;
  lastHumanMessageAt?: Date | null;
}) {
  return prisma.whatsAppConversation.create({
    data: {
      shopId,
      phoneNumber: '+18095551234',
      // `stateJson` es obligatorio en el modelo: guarda el estado de la conversación.
      stateJson: '{}',
      controlMode: data.controlMode,
      botResumesAt: data.botResumesAt ?? null,
      humanTakerId: data.humanTakerId ?? null,
    },
  });
}

describe('AI-04 — el bot se detiene tras un traspaso', () => {
  it('no responde mientras el control es humano', async () => {
    const c = await conversation({
      controlMode: 'HUMAN',
      humanTakerId: 'user_recepcion',
      botResumesAt: dentroDe(30),
    });

    const d = evaluateHandoffControl(
      { controlMode: c.controlMode, botResumesAt: c.botResumesAt, humanTakerId: c.humanTakerId },
      { now: AHORA, lastHumanMessageAt: hace(2) },
    );

    expect(d.allowed).toBe(false);
    expect(d.reason).toBe('human_control');
  });
});

describe('DEF-020 — un temporizador NO devuelve el control si hay actividad humana', () => {
  it('el bot sigue detenido aunque botResumesAt haya vencido, si la persona acaba de escribir', async () => {
    // Éste es el defecto: antes, `expired` bastaba para que el bot retomara.
    const c = await conversation({
      controlMode: 'HUMAN',
      humanTakerId: 'user_recepcion',
      botResumesAt: hace(5), // vencido
    });

    const d = evaluateHandoffControl(
      { controlMode: c.controlMode, botResumesAt: c.botResumesAt, humanTakerId: c.humanTakerId },
      { now: AHORA, lastHumanMessageAt: hace(3) }, // actividad reciente
    );

    expect(d.allowed).toBe(false);
    expect(d.reason).toBe('human_active');
  });

  it('sigue detenido si hay responsable asignado, aunque no haya escrito aún', async () => {
    // Asignado pero todavía sin responder: el bot no debe adelantarse.
    const c = await conversation({
      controlMode: 'HUMAN',
      humanTakerId: 'user_recepcion',
      botResumesAt: hace(5),
    });

    const d = evaluateHandoffControl(
      { controlMode: c.controlMode, botResumesAt: c.botResumesAt, humanTakerId: c.humanTakerId },
      { now: AHORA, lastHumanMessageAt: null },
    );

    expect(d.allowed).toBe(false);
  });

  it('el bot retoma si el temporizador venció Y no hay responsable ni actividad', async () => {
    // Caso legítimo: una pausa automática que nadie atendió.
    const c = await conversation({
      controlMode: 'BOT_PAUSED',
      humanTakerId: null,
      botResumesAt: hace(5),
    });

    const d = evaluateHandoffControl(
      { controlMode: c.controlMode, botResumesAt: c.botResumesAt, humanTakerId: c.humanTakerId },
      { now: AHORA, lastHumanMessageAt: null },
    );

    expect(d.allowed).toBe(true);
  });

  it('actividad humana antigua no mantiene el bloqueo indefinidamente', async () => {
    // Si nadie ha tocado la conversación en horas, dejarla bloqueada para siempre
    // significa que el paciente no recibe respuesta de nadie.
    const c = await conversation({
      controlMode: 'BOT_PAUSED',
      humanTakerId: null,
      botResumesAt: hace(300),
    });

    const d = evaluateHandoffControl(
      { controlMode: c.controlMode, botResumesAt: c.botResumesAt, humanTakerId: c.humanTakerId },
      { now: AHORA, lastHumanMessageAt: hace(240) },
    );

    expect(d.allowed).toBe(true);
  });
});

describe('T23 — devolución explícita', () => {
  it('el control vuelve al bot cuando se libera de forma explícita', async () => {
    const c = await conversation({ controlMode: 'BOT', humanTakerId: null, botResumesAt: null });

    const d = evaluateHandoffControl(
      { controlMode: c.controlMode, botResumesAt: c.botResumesAt, humanTakerId: c.humanTakerId },
      { now: AHORA, lastHumanMessageAt: hace(1) },
    );

    // Liberado explícitamente: ni siquiera una actividad reciente lo impide.
    expect(d.allowed).toBe(true);
  });
});

describe('robustez', () => {
  it('sin conversación registrada, el bot puede responder', async () => {
    const d = evaluateHandoffControl(null, { now: AHORA, lastHumanMessageAt: null });
    expect(d.allowed).toBe(true);
  });

  it('un modo desconocido no habilita al bot en silencio', async () => {
    // Falla cerrado: un valor no previsto no debe interpretarse como «puede responder».
    const d = evaluateHandoffControl(
      { controlMode: 'ALGO_RARO', botResumesAt: null, humanTakerId: 'user_1' },
      { now: AHORA, lastHumanMessageAt: hace(1) },
    );
    expect(d.allowed).toBe(false);
  });
});
