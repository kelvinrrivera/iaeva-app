/**
 * T23 — Conocimiento aprobado.
 *
 * Una FAQ **es texto que llega literalmente a un paciente que pregunta**. Antes no tenía
 * estado, autor ni versión: cualquiera con acceso al catálogo cambiaba lo que el agente
 * responde, sin revisión y sin rastro.
 *
 * El escenario que el plan pide probar —«cambio de FAQ durante conversación»— es el que
 * mejor explica por qué: si editar no retirase la aprobación, un cambio a medio escribir
 * llegaría al paciente que está preguntando en ese momento.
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
  createFaq,
  updateFaq,
  approveFaq,
  archiveFaq,
  listApprovedFaqs,
  faqHistory,
} from '@/lib/knowledge/faq-service';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;

const AHORA = new Date('2026-09-23T12:00:00Z');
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
  await prisma.fAQRevision.deleteMany({});
  await prisma.fAQ.deleteMany({});
});

const contenido = {
  question: '¿Cuál es el horario?',
  answer: 'Abrimos de lunes a viernes de 8 a 6.',
};

describe('T23 — solo lo aprobado llega al paciente', () => {
  it('una FAQ nace en borrador', async () => {
    const r = await createFaq(prisma, ctxA(), contenido);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.status).toBe('draft');
  });

  it('un borrador NO se sirve', async () => {
    // Una respuesta a medio escribir no puede llegar a nadie.
    await createFaq(prisma, ctxA(), contenido);
    expect(await listApprovedFaqs(prisma, { shopId: shopA })).toHaveLength(0);
  });

  it('una aprobada sí se sirve', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;

    await approveFaq(prisma, ctxA(), c.id, { now: AHORA });
    const servidas = await listApprovedFaqs(prisma, { shopId: shopA }, { now: AHORA });

    expect(servidas).toHaveLength(1);
    expect(servidas[0].answer).toContain('lunes a viernes');
  });

  it('una archivada deja de servirse', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;
    await approveFaq(prisma, ctxA(), c.id, { now: AHORA });
    await archiveFaq(prisma, ctxA(), c.id);

    expect(await listApprovedFaqs(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(0);
  });

  it('una caducada deja de servirse sola', async () => {
    // Un horario aprobado hace tres años puede ser sencillamente falso.
    const c = await createFaq(prisma, ctxA(), {
      ...contenido,
      expiresAt: new Date(AHORA.getTime() - 1000),
    });
    if (!c.ok) return;
    await approveFaq(prisma, ctxA(), c.id, { now: AHORA });

    expect(await listApprovedFaqs(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(0);
  });

  it('una con caducidad futura sigue sirviéndose', async () => {
    const c = await createFaq(prisma, ctxA(), {
      ...contenido,
      expiresAt: new Date(AHORA.getTime() + 86_400_000),
    });
    if (!c.ok) return;
    await approveFaq(prisma, ctxA(), c.id, { now: AHORA });

    expect(await listApprovedFaqs(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(1);
  });
});

describe('T23 — cambio de FAQ durante una conversación', () => {
  it('editar retira la aprobación', async () => {
    // El escenario del plan. Si editar no retirase el sello, un cambio a medio escribir
    // llegaría al paciente que está preguntando en ese momento.
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;
    await approveFaq(prisma, ctxA(), c.id, { now: AHORA });
    expect(await listApprovedFaqs(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(1);

    await updateFaq(prisma, ctxA(), c.id, {
      question: contenido.question,
      answer: 'Abrimos de 9 a 5 (texto a medio corregir…',
    });

    // Deja de servirse hasta que alguien la vuelva a aprobar.
    expect(await listApprovedFaqs(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(0);
  });

  it('el contenido nuevo se sirve solo tras reaprobar', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;
    await approveFaq(prisma, ctxA(), c.id, { now: AHORA });
    await updateFaq(prisma, ctxA(), c.id, {
      question: contenido.question,
      answer: 'Abrimos de 9 a 5.',
    });
    await approveFaq(prisma, ctxA(), c.id, { now: AHORA });

    const servidas = await listApprovedFaqs(prisma, { shopId: shopA }, { now: AHORA });
    expect(servidas[0].answer).toBe('Abrimos de 9 a 5.');
  });

  it('cada edición incrementa la revisión', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;

    const r1 = await updateFaq(prisma, ctxA(), c.id, { ...contenido, answer: 'v2' });
    const r2 = await updateFaq(prisma, ctxA(), c.id, { ...contenido, answer: 'v3' });

    expect(r1.ok && r1.revision).toBe(2);
    expect(r2.ok && r2.revision).toBe(3);
  });
});

describe('T23 — historial: qué le dijimos exactamente', () => {
  it('guarda las versiones anteriores', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;
    await updateFaq(prisma, ctxA(), c.id, { ...contenido, answer: 'Segunda versión.' });

    const historial = await faqHistory(prisma, { shopId: shopA }, c.id);
    expect(historial.length).toBeGreaterThanOrEqual(2);
    expect(historial.some((h) => h.answer.includes('lunes a viernes'))).toBe(true);
  });

  it('el historial registra quién aprobó', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;
    await approveFaq(prisma, ctxA(), c.id, { now: AHORA });

    const historial = await faqHistory(prisma, { shopId: shopA }, c.id);
    expect(historial.some((h) => h.approvedById === 'user_recepcion')).toBe(true);
  });

  it('archivar no borra el historial', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;
    await approveFaq(prisma, ctxA(), c.id, { now: AHORA });
    await archiveFaq(prisma, ctxA(), c.id);

    expect((await faqHistory(prisma, { shopId: shopA }, c.id)).length).toBeGreaterThan(0);
  });
});

describe('T23 — revisión clínica', () => {
  it('una FAQ asistencial no se aprueba sin revisor clínico', async () => {
    const c = await createFaq(prisma, ctxA(), {
      question: '¿Puedo tomar algo antes de la cita?',
      answer: 'Depende del tratamiento; consúltalo con tu profesional.',
      clinicalReviewRequired: true,
    });
    if (!c.ok) return;

    const r = await approveFaq(prisma, ctxA(), c.id, { now: AHORA });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('CLINICAL_REVIEW_REQUIRED');

    // Y no se sirve.
    expect(await listApprovedFaqs(prisma, { shopId: shopA }, { now: AHORA })).toHaveLength(0);
  });

  it('con revisor clínico sí se aprueba, y consta quién', async () => {
    const c = await createFaq(prisma, ctxA(), {
      question: '¿Puedo tomar algo antes?',
      answer: 'Consúltalo con tu profesional.',
      clinicalReviewRequired: true,
    });
    if (!c.ok) return;

    const r = await approveFaq(prisma, ctxA(), c.id, {
      clinicalReviewerId: 'dra_perez', now: AHORA,
    });
    expect(r.ok).toBe(true);

    const row = await prisma.fAQ.findUniqueOrThrow({ where: { id: c.id } });
    // Quien responde de la revisión es quien queda registrado.
    expect(row.approvedById).toBe('dra_perez');
  });

  it('una FAQ administrativa no exige revisor clínico', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;
    expect((await approveFaq(prisma, ctxA(), c.id, { now: AHORA })).ok).toBe(true);
  });
});

describe('T23 — la base impide una aprobación sin responsable', () => {
  it('no se puede marcar approved sin aprobador', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;

    await expect(
      prisma.fAQ.update({
        where: { id: c.id },
        data: { status: 'approved', approvedById: null, approvedAt: null },
      }),
    ).rejects.toThrow();
  });
});

describe('T23 — aislamiento entre clínicas', () => {
  it('la FAQ de A no se sirve en B', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;
    await approveFaq(prisma, ctxA(), c.id, { now: AHORA });

    expect(await listApprovedFaqs(prisma, { shopId: shopB }, { now: AHORA })).toHaveLength(0);
  });

  it('no se puede aprobar una FAQ de otra clínica', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;

    const r = await approveFaq(
      prisma, { shopId: shopB, actorId: 'user_b' }, c.id, { now: AHORA },
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_FOUND');
  });

  it('el historial de A no es visible desde B', async () => {
    const c = await createFaq(prisma, ctxA(), contenido);
    if (!c.ok) return;

    expect(await faqHistory(prisma, { shopId: shopB }, c.id)).toHaveLength(0);
  });
});

describe('T23 — contenido vacío', () => {
  it('no se crea una FAQ sin respuesta', async () => {
    const r = await createFaq(prisma, ctxA(), { question: '¿Horario?', answer: '   ' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('EMPTY_CONTENT');
  });
});
