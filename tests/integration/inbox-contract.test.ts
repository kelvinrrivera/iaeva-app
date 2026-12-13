/**
 * T45 — Contrato de conversación.
 *
 * El plan lo dice sin margen: **«un conversationId conocido no autoriza acceso»**. Esa
 * frase es la mitad de este fichero, porque un id de conversación viaja en una URL y
 * acaba en historiales, capturas y registros.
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
  canAccessConversation,
  canReplyToConversation,
  canAssign,
} from '@/lib/inbox/permissions';
import { listConversations, listMessages, listNotes, markRead } from '@/lib/inbox/queries';
import { encodeCursor, decodeCursor } from '@/lib/inbox/types';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;
let convA: string;
let convB: string;

const USER_A = 'user_recepcion_a';
const OTRO_A = 'user_recepcion_a2';
const USER_B = 'user_recepcion_b';

const actorA = () => ({ id: USER_A, shopId: shopA, role: 'ORG_ADMIN' as const });
const actorB = () => ({ id: USER_B, shopId: shopB, role: 'ORG_ADMIN' as const });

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
  await prisma.inboxReadCursor.deleteMany({});
  await prisma.conversationNote.deleteMany({});
  await prisma.inboxMessage.deleteMany({});
  await prisma.whatsAppConversation.deleteMany({});

  convA = (await prisma.whatsAppConversation.create({
    data: { shopId: shopA, phoneNumber: '18095551111', stateJson: '{}' },
  })).id;
  convB = (await prisma.whatsAppConversation.create({
    data: { shopId: shopB, phoneNumber: '18095552222', stateJson: '{}' },
  })).id;
});

async function msg(
  conversationId: string,
  shopId: string,
  over: Record<string, unknown> = {},
) {
  return prisma.inboxMessage.create({
    data: {
      shopId,
      conversationId,
      actorKind: 'patient',
      direction: 'inbound',
      body: 'Hola',
      updatedAt: new Date(),
      ...over,
    },
  });
}

describe('T45 — un conversationId conocido no autoriza', () => {
  it('no se puede acceder a la conversación de otra clínica', async () => {
    const r = await canAccessConversation(prisma, actorA(), convB);
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.code).toBe('NOT_FOUND');
  });

  it('no se distingue «no existe» de «es de otra clínica»', async () => {
    // Distinguirlas convertiría la ruta en un detector de conversaciones ajenas.
    const ajena = await canAccessConversation(prisma, actorA(), convB);
    const inexistente = await canAccessConversation(prisma, actorA(), 'conv_inventada');

    expect(ajena.allowed).toBe(false);
    expect(inexistente.allowed).toBe(false);
    if (!ajena.allowed && !inexistente.allowed) {
      expect(ajena.code).toBe(inexistente.code);
      expect(ajena.detail).toBe(inexistente.detail);
    }
  });

  it('una sesión sin clínica no accede a nada', async () => {
    const r = await canAccessConversation(
      prisma, { id: USER_A, shopId: null, role: 'ORG_ADMIN' }, convA,
    );
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.code).toBe('NO_TENANT');
  });

  it('un rol sin acceso a bandeja no entra', async () => {
    const r = await canAccessConversation(
      prisma, { id: USER_A, shopId: shopA, role: 'CUSTOMER' }, convA,
    );
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.code).toBe('ROLE_FORBIDDEN');
  });

  it('con clínica y rol correctos sí accede', async () => {
    expect((await canAccessConversation(prisma, actorA(), convA)).allowed).toBe(true);
  });
});

describe('T45 — aislamiento de mensajes', () => {
  it('los mensajes de otra clínica no se listan', async () => {
    await msg(convB, shopB, { body: 'Secreto de B' });

    const page = await listMessages(prisma, { shopId: shopA }, convB);
    expect(page.messages).toHaveLength(0);
  });

  it('la lista de conversaciones no cruza clínicas', async () => {
    const lista = await listConversations(prisma, { shopId: shopA, userId: USER_A });
    expect(lista.map((c) => c.id)).toEqual([convA]);
  });

  it('las notas de otra clínica no se leen', async () => {
    await prisma.conversationNote.create({
      data: {
        shopId: shopB, conversationId: convB, authorId: USER_B,
        body: 'Nota interna de B', updatedAt: new Date(),
      },
    });

    expect(await listNotes(prisma, { shopId: shopA }, convB)).toHaveLength(0);
  });

  it('el cursor de lectura no cruza clínicas', async () => {
    await markRead(prisma, { shopId: shopA, userId: USER_A }, convA);

    const deB = await prisma.inboxReadCursor.findMany({ where: { shopId: shopB } });
    expect(deB).toHaveLength(0);
  });
});

describe('T45 — quién escribió qué', () => {
  it('un mensaje del equipo exige decir quién', async () => {
    // Sin esto, una bandeja con dos recepcionistas no puede decir quién dijo qué, que es
    // justo lo que hace falta cuando un paciente reclama.
    await expect(
      prisma.inboxMessage.create({
        data: {
          shopId: shopA, conversationId: convA, actorKind: 'staff',
          direction: 'outbound', body: 'Hola', updatedAt: new Date(),
        },
      }),
    ).rejects.toThrow();
  });

  it('con actorId sí se acepta', async () => {
    const m = await msg(convA, shopA, {
      actorKind: 'staff', actorId: USER_A, direction: 'outbound', body: 'Le confirmo',
    });
    expect(m.actorId).toBe(USER_A);
  });

  it('la IA no necesita actorId', async () => {
    const m = await msg(convA, shopA, { actorKind: 'ai', direction: 'outbound' });
    expect(m.actorId).toBeNull();
  });

  it('un actorKind inventado se rechaza', async () => {
    await expect(
      msg(convA, shopA, { actorKind: 'robot' }),
    ).rejects.toThrow();
  });
});

describe('T45 — no se afirma entrega sin evidencia', () => {
  it('no se puede marcar entregado sin marca temporal', async () => {
    await expect(
      msg(convA, shopA, { direction: 'outbound', actorKind: 'ai', deliveryStatus: 'delivered' }),
    ).rejects.toThrow();
  });

  it('no se puede marcar leído sin marca temporal', async () => {
    // Un «leído» inventado es una afirmación sobre lo que otra persona hizo.
    await expect(
      msg(convA, shopA, { direction: 'outbound', actorKind: 'ai', deliveryStatus: 'read' }),
    ).rejects.toThrow();
  });

  it('con el recibo real sí se acepta', async () => {
    const m = await msg(convA, shopA, {
      direction: 'outbound', actorKind: 'ai',
      deliveryStatus: 'read', readAt: new Date(), deliveredAt: new Date(),
    });
    expect(m.deliveryStatus).toBe('read');
  });

  it('`unknown` es un estado válido', async () => {
    // Cuando se pierde el ACK no se sabe si llegó. Mostrarlo como fallido invita a
    // reenviar algo que quizá ya se entregó.
    const m = await msg(convA, shopA, {
      direction: 'outbound', actorKind: 'ai', deliveryStatus: 'unknown',
    });
    expect(m.deliveryStatus).toBe('unknown');
  });
});

describe('T45 — identidad de proveedor e idempotencia', () => {
  it('el mismo providerMessageId no se duplica en una clínica', async () => {
    await msg(convA, shopA, { providerMessageId: 'wamid.ABC' });

    await expect(
      msg(convA, shopA, { providerMessageId: 'wamid.ABC' }),
    ).rejects.toThrow();
  });

  it('dos clínicas pueden tener el mismo id de proveedor', async () => {
    // Cuentas de Meta distintas: el mismo id no significa el mismo mensaje. Un único
    // global haría que el mensaje de una tumbara el de la otra.
    await msg(convA, shopA, { providerMessageId: 'wamid.ABC' });
    await msg(convB, shopB, { providerMessageId: 'wamid.ABC' });

    expect(await prisma.inboxMessage.count()).toBe(2);
  });

  it('el clientMessageId da idempotencia de envío', async () => {
    await msg(convA, shopA, { clientMessageId: 'local-1', direction: 'outbound', actorKind: 'ai' });

    await expect(
      msg(convA, shopA, { clientMessageId: 'local-1', direction: 'outbound', actorKind: 'ai' }),
    ).rejects.toThrow();
  });

  it('varios mensajes sin id de proveedor conviven', async () => {
    // NULL no colisiona con NULL: el índice es parcial por eso.
    await msg(convA, shopA);
    await msg(convA, shopA);
    expect(await prisma.inboxMessage.count({ where: { shopId: shopA } })).toBe(2);
  });
});

describe('T45 — paginación por cursor', () => {
  it('no repite ni se salta mensajes', async () => {
    const base = new Date('2026-09-24T10:00:00Z');
    for (let i = 0; i < 25; i++) {
      await msg(convA, shopA, {
        body: `m${i}`,
        createdAt: new Date(base.getTime() + i * 1000),
      });
    }

    const p1 = await listMessages(prisma, { shopId: shopA }, convA, { limit: 10 });
    expect(p1.messages).toHaveLength(10);
    expect(p1.hasMore).toBe(true);

    const p2 = await listMessages(prisma, { shopId: shopA }, convA, {
      limit: 10, cursor: p1.nextCursor,
    });
    const p3 = await listMessages(prisma, { shopId: shopA }, convA, {
      limit: 10, cursor: p2.nextCursor,
    });

    const ids = [...p1.messages, ...p2.messages, ...p3.messages].map((m) => m.id);
    expect(new Set(ids).size).toBe(25);
    expect(p3.hasMore).toBe(false);
  });

  it('un mensaje nuevo no desplaza la ventana', async () => {
    // Con OFFSET, quien sube por el historial ve uno repetido o se salta otro.
    const base = new Date('2026-09-24T10:00:00Z');
    for (let i = 0; i < 12; i++) {
      await msg(convA, shopA, { body: `m${i}`, createdAt: new Date(base.getTime() + i * 1000) });
    }

    const p1 = await listMessages(prisma, { shopId: shopA }, convA, { limit: 5 });

    // Llega uno nuevo mientras la persona lee.
    await msg(convA, shopA, { body: 'nuevo', createdAt: new Date(base.getTime() + 99_000) });

    const p2 = await listMessages(prisma, { shopId: shopA }, convA, {
      limit: 5, cursor: p1.nextCursor,
    });

    const solapan = p2.messages.filter((m) => p1.messages.some((x) => x.id === m.id));
    expect(solapan).toHaveLength(0);
  });

  it('mensajes del mismo milisegundo se desempatan por id', async () => {
    const t = new Date('2026-09-24T10:00:00Z');
    for (let i = 0; i < 6; i++) await msg(convA, shopA, { body: `x${i}`, createdAt: t });

    const p1 = await listMessages(prisma, { shopId: shopA }, convA, { limit: 3 });
    const p2 = await listMessages(prisma, { shopId: shopA }, convA, {
      limit: 3, cursor: p1.nextCursor,
    });

    expect(new Set([...p1.messages, ...p2.messages].map((m) => m.id)).size).toBe(6);
  });

  it('un cursor corrupto se ignora', async () => {
    expect(decodeCursor('no-es-un-cursor')).toBeNull();
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor(null)).toBeNull();
  });

  it('un cursor válido va y vuelve', async () => {
    const c = { createdAt: '2026-09-24T10:00:00.000Z', id: 'abc' };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
  });
});

describe('T45 — no leídos por persona', () => {
  it('cuenta los entrantes posteriores al cursor propio', async () => {
    const base = new Date('2026-09-24T10:00:00Z');
    await msg(convA, shopA, { createdAt: base });
    await msg(convA, shopA, { createdAt: new Date(base.getTime() + 1000) });

    await markRead(prisma, { shopId: shopA, userId: USER_A }, convA,
      undefined, new Date(base.getTime() + 500));

    await msg(convA, shopA, { createdAt: new Date(base.getTime() + 2000) });

    const [c] = await listConversations(prisma, { shopId: shopA, userId: USER_A });
    expect(c.unreadCount).toBe(2);
  });

  it('el cursor de una persona no afecta a otra', async () => {
    // Un contador compartido haría que la conversación que abrió una recepcionista
    // apareciera leída para todas, y el resto dejaría de mirarla.
    await msg(convA, shopA);
    await markRead(prisma, { shopId: shopA, userId: USER_A }, convA);

    const paraOtro = await listConversations(prisma, { shopId: shopA, userId: OTRO_A });
    expect(paraOtro[0].unreadCount).toBe(1);
  });

  it('sin cursor, todo entrante está sin leer', async () => {
    await msg(convA, shopA);
    await msg(convA, shopA);

    const [c] = await listConversations(prisma, { shopId: shopA, userId: USER_A });
    expect(c.unreadCount).toBe(2);
  });

  it('lo saliente no cuenta como no leído', async () => {
    await msg(convA, shopA, { direction: 'outbound', actorKind: 'ai' });

    const [c] = await listConversations(prisma, { shopId: shopA, userId: USER_A });
    expect(c.unreadCount).toBe(0);
  });
});

describe('T45 — responder exige ser quien la aceptó', () => {
  it('sin responsable, cualquiera del equipo puede', async () => {
    expect((await canReplyToConversation(prisma, actorA(), convA)).allowed).toBe(true);
  });

  it('quien la aceptó puede responder', async () => {
    await prisma.whatsAppConversation.update({
      where: { id: convA }, data: { humanTakerId: USER_A, controlMode: 'HUMAN' },
    });

    expect((await canReplyToConversation(prisma, actorA(), convA)).allowed).toBe(true);
  });

  it('otra persona no responde por encima', async () => {
    // Si dos recepcionistas responden a la vez, el paciente recibe dos respuestas
    // distintas al mismo mensaje y no sabe cuál vale.
    await prisma.whatsAppConversation.update({
      where: { id: convA }, data: { humanTakerId: OTRO_A, controlMode: 'HUMAN' },
    });

    const r = await canReplyToConversation(prisma, actorA(), convA);
    expect(r.allowed).toBe(false);
    if (!r.allowed) {
      expect(r.code).toBe('NOT_OWNER');
      expect(r.detail).toMatch(/transfiera/i);
    }
  });

  it('el aislamiento se aplica antes que la propiedad', async () => {
    const r = await canReplyToConversation(prisma, actorA(), convB);
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.code).toBe('NOT_FOUND');
  });
});

describe('T45 — notas separadas de los mensajes', () => {
  it('una nota no vive en la tabla de mensajes', async () => {
    // Si una nota fuera un mensaje con bandera, bastaría un `where` olvidado para que
    // saliera por WhatsApp. Aquí no hay camino.
    await prisma.conversationNote.create({
      data: {
        shopId: shopA, conversationId: convA, authorId: USER_A,
        body: 'Llamó tres veces, está molesto', updatedAt: new Date(),
      },
    });

    const page = await listMessages(prisma, { shopId: shopA }, convA);
    expect(page.messages).toHaveLength(0);
  });

  it('una nota vacía se rechaza', async () => {
    await expect(
      prisma.conversationNote.create({
        data: {
          shopId: shopA, conversationId: convA, authorId: USER_A,
          body: '   ', updatedAt: new Date(),
        },
      }),
    ).rejects.toThrow();
  });

  it('las menciones se guardan', async () => {
    await prisma.conversationNote.create({
      data: {
        shopId: shopA, conversationId: convA, authorId: USER_A,
        body: 'Que lo mire Ana', mentions: ['user_ana'], updatedAt: new Date(),
      },
    });

    const [n] = await listNotes(prisma, { shopId: shopA }, convA);
    expect(n.mentions).toEqual(['user_ana']);
  });
});

describe('T45 — no se filtra la referencia del adjunto', () => {
  it('se expone que hay adjunto, no dónde está', async () => {
    // La URL del proveedor caduca y deja ver el canal interno.
    await msg(convA, shopA, {
      mediaRef: 'https://lookaside.fbsbx.com/secreto', mediaType: 'audio/ogg', body: null,
    });

    const page = await listMessages(prisma, { shopId: shopA }, convA);
    expect(page.messages[0].hasMedia).toBe(true);
    expect(JSON.stringify(page.messages[0])).not.toContain('lookaside');
  });
});

describe('T45 — reasignar', () => {
  it('un administrador puede', () => {
    expect(canAssign({ id: USER_A, shopId: shopA, role: 'ORG_ADMIN' })).toBe(true);
  });

  it('un profesional no', () => {
    expect(canAssign({ id: USER_A, shopId: shopA, role: 'PROFESSIONAL' })).toBe(false);
  });
});

describe('Bandeja — nombre del contacto', () => {
  it('reconoce al paciente aunque su teléfono esté guardado con guiones', async () => {
    const cli = await prisma.client.create({
      data: { shopId: shopA, name: 'Ana Pérez', phoneNumber: '809-555-1111' },
    });
    try {
      const [c] = await listConversations(prisma, { shopId: shopA, userId: USER_A });
      expect(c.clientName).toBe('Ana Pérez');
    } finally {
      await prisma.client.delete({ where: { id: cli.id } });
    }
  });

  it('sin ficha muestra el nombre de WhatsApp, sin hacerlo pasar por paciente', async () => {
    await prisma.whatsAppConversation.update({ where: { id: convA }, data: { contactName: 'Juanca 🔥' } });
    const [c] = await listConversations(prisma, { shopId: shopA, userId: USER_A });
    expect(c.clientName).toBeNull();
    expect(c.whatsappName).toBe('Juanca 🔥');
  });

  it('se puede buscar por el nombre de WhatsApp', async () => {
    await prisma.whatsAppConversation.update({ where: { id: convA }, data: { contactName: 'Juanca 🔥' } });
    const r = await listConversations(prisma, { shopId: shopA, userId: USER_A }, { search: 'juanca' });
    expect(r.map((c) => c.id)).toEqual([convA]);
  });
});
