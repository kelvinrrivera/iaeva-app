/**
 * T40 — Propuestas de conocimiento.
 *
 * Una propuesta no es una FAQ: es la constatación de que haría falta una. Lo que define
 * este módulo es lo que **no** hace.
 *
 * **No aprende de conversaciones de pacientes.** El plan lo prohíbe por dos razones que se
 * suman: ese texto es un dato de salud, y una respuesta que funcionó una vez puede ser
 * incorrecta — publicarla sin que nadie la lea propaga el error a todos los que pregunten
 * lo mismo.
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
  registerGap,
  draftProposal,
  publishProposal,
  rollbackProposal,
  listPendingProposals,
  containsPatientText,
} from '@/lib/knowledge/proposals';
import { listApprovedFaqs } from '@/lib/knowledge/faq-service';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;

const AHORA = new Date('2026-09-24T12:00:00Z');
const ctxA = () => ({ shopId: shopA, actorId: 'user_recepcion' });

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
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.knowledgeProposal.deleteMany({});
  await prisma.fAQRevision.deleteMany({});
  await prisma.fAQ.deleteMany({});
});

const TEMA = 'horario de apertura los sábados';

describe('T40 — no se aprende de conversaciones de pacientes', () => {
  it('rechaza un tema que parece un mensaje', async () => {
    const r = await registerGap(prisma, { shopId: shopA }, {
      topic: 'Hola buenas, quería saber si abren los sábados porque trabajo entre semana',
    });

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('LOOKS_LIKE_PATIENT_TEXT');
  });

  it('reconoce marcas de conversación', async () => {
    for (const t of [
      'hola necesito una cita',
      'buenos días tengo una duda',
      'gracias por la info',
      'me duele desde ayer',
      'llámame al +18095551234',
      'escríbeme a maria@ejemplo.test',
    ]) {
      expect(containsPatientText(t), t).toBe(true);
    }
  });

  it('acepta una formulación neutra', async () => {
    for (const t of [
      'horario de apertura los sábados',
      'formas de pago aceptadas',
      'política de cancelación',
    ]) {
      expect(containsPatientText(t), t).toBe(false);
    }
  });

  it('un párrafo largo se rechaza aunque no tenga marcas', async () => {
    // Un tema es corto por naturaleza; un párrafo es casi seguro un mensaje pegado.
    expect(containsPatientText('x'.repeat(200))).toBe(true);
  });
});

describe('T40 — sin fuente no se publica', () => {
  it('no se puede redactar sin indicar la fuente', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;

    const r = await draftProposal(prisma, ctxA(), g.id, {
      answer: 'Abrimos de 9 a 14.',
      source: '   ',
    });

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('MISSING_SOURCE');
  });

  it('el motivo explica por qué importa', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;

    const r = await draftProposal(prisma, ctxA(), g.id, { answer: 'X', source: '' });
    if (!r.ok) expect(r.detail).toMatch(/inventada|origen/i);
  });

  it('la base impide aprobar sin fuente', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;

    await expect(
      prisma.knowledgeProposal.update({
        where: { id: g.id },
        data: { status: 'approved' },
      }),
    ).rejects.toThrow();
  });

  it('una propuesta pendiente no se puede publicar', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;

    const r = await publishProposal(prisma, ctxA(), g.id, { now: AHORA });
    expect(r.ok).toBe(false);
  });
});

describe('T40 — la fuente caduca', () => {
  it('una fuente vencida bloquea la publicación', async () => {
    // Un horario citado de una web que cambió deja de ser cierto sin que nadie lo toque.
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;

    await draftProposal(prisma, ctxA(), g.id, {
      answer: 'Abrimos de 9 a 14.',
      source: 'Horario publicado en la web de la clínica',
      sourceExpiresAt: new Date(AHORA.getTime() - 1000),
    });

    const r = await publishProposal(prisma, ctxA(), g.id, { now: AHORA });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('SOURCE_EXPIRED');
  });

  it('una fuente vigente sí publica', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;

    await draftProposal(prisma, ctxA(), g.id, {
      answer: 'Abrimos de 9 a 14.',
      source: 'Horario de la web',
      sourceExpiresAt: new Date(AHORA.getTime() + 86_400_000),
    });

    expect((await publishProposal(prisma, ctxA(), g.id, { now: AHORA })).ok).toBe(true);
  });

  it('sin caducidad declarada, no caduca', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;

    await draftProposal(prisma, ctxA(), g.id, {
      answer: 'Abrimos de 9 a 14.', source: 'Web',
    });
    expect((await publishProposal(prisma, ctxA(), g.id, { now: AHORA })).ok).toBe(true);
  });
});

describe('T40 — dos clics generan una sola versión', () => {
  it('publicar dos veces devuelve la misma FAQ', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;
    await draftProposal(prisma, ctxA(), g.id, { answer: 'De 9 a 14.', source: 'Web' });

    const a = await publishProposal(prisma, ctxA(), g.id, { now: AHORA });
    const b = await publishProposal(prisma, ctxA(), g.id, { now: AHORA });

    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(b.faqId).toBe(a.faqId);

    // Y el catálogo no tiene la respuesta duplicada.
    expect(await prisma.fAQ.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('la FAQ publicada se sirve al agente', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;
    await draftProposal(prisma, ctxA(), g.id, { answer: 'De 9 a 14.', source: 'Web' });
    await publishProposal(prisma, ctxA(), g.id, { now: AHORA });

    const servidas = await listApprovedFaqs(prisma, { shopId: shopA }, { now: AHORA });
    expect(servidas).toHaveLength(1);
    expect(servidas[0].answer).toBe('De 9 a 14.');
  });
});

describe('T40 — rollback', () => {
  it('retirar archiva la FAQ y conserva la propuesta', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;
    await draftProposal(prisma, ctxA(), g.id, { answer: 'De 9 a 14.', source: 'Web' });
    await publishProposal(prisma, ctxA(), g.id, { now: AHORA });

    const r = await rollbackProposal(prisma, ctxA(), g.id);
    expect(r.ok).toBe(true);

    // Deja de servirse…
    expect(await listApprovedFaqs(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(0);
    // …pero la respuesta y su fuente se conservan para corregirlas.
    const p = await prisma.knowledgeProposal.findUniqueOrThrow({ where: { id: g.id } });
    expect(p.status).toBe('drafted');
    expect(p.draftAnswer).toBe('De 9 a 14.');
    expect(p.source).toBe('Web');
  });

  it('no se borra el historial de lo publicado', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;
    await draftProposal(prisma, ctxA(), g.id, { answer: 'De 9 a 14.', source: 'Web' });
    await publishProposal(prisma, ctxA(), g.id, { now: AHORA });
    await rollbackProposal(prisma, ctxA(), g.id);

    // La FAQ sigue existiendo, archivada: es lo que permite responder si alguien reclama.
    expect(await prisma.fAQ.count({ where: { shopId: shopA } })).toBe(1);
  });
});

describe('T40 — priorización sin puntuar pacientes', () => {
  it('la misma laguna incrementa el contador, no duplica', async () => {
    await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    const tercera = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });

    if (tercera.ok) expect(tercera.occurrences).toBe(3);
    expect(await prisma.knowledgeProposal.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('lo más preguntado aparece primero', async () => {
    await registerGap(prisma, { shopId: shopA }, { topic: 'poco frecuente' });
    for (let i = 0; i < 5; i++) {
      await registerGap(prisma, { shopId: shopA }, { topic: 'muy frecuente' });
    }

    const lista = await listPendingProposals(prisma, { shopId: shopA }, { now: AHORA });
    expect(lista[0].topic).toBe('muy frecuente');
    expect(lista[0].occurrences).toBe(5);
  });

  it('la lista marca lo que falta de cada propuesta', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;

    const [sinFuente] = await listPendingProposals(prisma, { shopId: shopA }, { now: AHORA });
    expect(sinFuente.hasSource).toBe(false);

    await draftProposal(prisma, ctxA(), g.id, {
      answer: 'De 9 a 14.', source: 'Web',
      sourceExpiresAt: new Date(AHORA.getTime() - 1000),
    });

    const [caducada] = await listPendingProposals(prisma, { shopId: shopA }, { now: AHORA });
    expect(caducada.hasSource).toBe(true);
    expect(caducada.sourceExpired).toBe(true);
  });
});

describe('T40 — aislamiento entre clínicas', () => {
  it('una propuesta de A no se ve desde B', async () => {
    await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    expect(await listPendingProposals(prisma, { shopId: shopB }, { now: AHORA })).toHaveLength(0);
  });

  it('no se puede publicar una propuesta de otra clínica', async () => {
    const g = await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    if (!g.ok) return;
    await draftProposal(prisma, ctxA(), g.id, { answer: 'X', source: 'Web' });

    const r = await publishProposal(
      prisma, { shopId: shopB, actorId: 'user_b' }, g.id, { now: AHORA },
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_FOUND');
  });

  it('el mismo tema en dos clínicas son propuestas distintas', async () => {
    await registerGap(prisma, { shopId: shopA }, { topic: TEMA });
    await registerGap(prisma, { shopId: shopB }, { topic: TEMA });

    expect(await prisma.knowledgeProposal.count()).toBe(2);
  });
});
