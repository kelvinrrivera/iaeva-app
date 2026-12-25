/**
 * Consultas de la bandeja (T45).
 *
 * Todo filtra por `shopId` en la propia consulta, no después. Filtrar en memoria significa
 * que los datos ajenos ya salieron de la base, y basta un `map` mal puesto para que
 * lleguen al navegador.
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import { phoneLookupVariants } from '@/lib/phone';
import { attachmentLabel } from '@/lib/whatsapp/inbound-attachment';
import {
  type ConversationFilter,
  type ConversationListItem,
  type InboxMessageView,
  type MessagePage,
  type MessageCursor,
  type ActorKind,
  type MessageDirection,
  type DeliveryStatus,
  type ConversationNoteView,
} from './types';

/** Un borrador sigue abierto mientras espera decisión o se está enviando. */
export const OPEN_DRAFT_STATUSES = ['PENDING', 'SENDING'];

const PREVIEW_LENGTH = 80;
const DEFAULT_PAGE_SIZE = 30;
const MAX_PAGE_SIZE = 100;

/**
 * Conversaciones de una clínica.
 *
 * El recuento de no leídos es **por persona**: cuenta los mensajes entrantes posteriores a
 * su propio cursor. Un contador compartido haría que la conversación que abrió una
 * recepcionista apareciera leída para todas, y el resto dejaría de mirarla.
 */
export async function listConversations(
  prisma: PrismaClient,
  ctx: { shopId: string; userId: string; scope?: Prisma.WhatsAppConversationWhereInput | null },
  opts: { filter?: ConversationFilter; search?: string; limit?: number } = {},
): Promise<ConversationListItem[]> {
  const limit = Math.min(opts.limit ?? 50, 100);

  const where: Record<string, unknown> = { shopId: ctx.shopId };

  switch (opts.filter) {
    case 'ai_handling':
      where.controlMode = 'BOT';
      break;
    case 'waiting_human':
      // Pedida y sin responsable: es la cola que hay que vaciar.
      // `markHumanTakeover` guarda HUMAN sin responsable; antes se buscaba BOT_PAUSED, que
      // nadie escribe, y esta cola salía siempre vacía. Si alguien contestó desde el móvil
      // de la clínica tampoco hay responsable, pero el paciente ya no espera.
      where.controlMode = { in: ['HUMAN', 'BOT_PAUSED'] };
      where.humanTakerId = null;
      where.AND = [{ OR: [{ takeoverReason: null }, { takeoverReason: { not: 'manual_reply' } }] }];
      break;
    case 'mine':
      where.humanTakerId = ctx.userId;
      break;
    case 'team':
      where.humanTakerId = { not: null, notIn: [ctx.userId] };
      break;
    case 'needs_approval': {
      const open = await prisma.assistantDraft.findMany({
        where: { shopId: ctx.shopId, status: { in: OPEN_DRAFT_STATUSES } },
        select: { conversationId: true },
        distinct: ['conversationId'],
      });
      where.id = { in: open.map((d) => d.conversationId) };
      break;
    }
    case 'resolved':
      where.controlMode = 'BOT';
      where.humanTookOverAt = { not: null };
      break;
  }

  // La búsqueda va por teléfono. **No busca en el cuerpo de los mensajes**: el contenido
  // de una conversación sanitaria no se indexa para búsqueda libre sin una decisión
  // explícita sobre retención y permisos, que no está tomada.
  if (opts.search?.trim()) {
    const q = opts.search.trim();
    where.OR = [
      { phoneNumber: { contains: q.replace(/\D/g, '') || q } },
      { contactName: { contains: q, mode: 'insensitive' } },
    ];
  }

  // Un profesional solo recibe las suyas; los demás pueden filtrar por profesional (lib/auth/scope.ts).
  if (ctx.scope) where.AND = [...((where.AND as unknown[]) ?? []), ctx.scope];

  const convs = await prisma.whatsAppConversation.findMany({
    where,
    orderBy: { lastActivityAt: 'desc' },
    take: limit,
    select: {
      id: true, phoneNumber: true, controlMode: true,
      humanTakerId: true, lastActivityAt: true, contactName: true,
    },
  });

  if (convs.length === 0) return [];

  const ids = convs.map((c) => c.id);
  const variantesDe = new Map<string, string>();
  for (const c of convs) {
    for (const v of phoneLookupVariants(c.phoneNumber)) variantesDe.set(v, c.phoneNumber);
  }

  const [cursores, ultimos, clientes, borradores] = await Promise.all([
    prisma.inboxReadCursor.findMany({
      where: { shopId: ctx.shopId, userId: ctx.userId, conversationId: { in: ids } },
      select: { conversationId: true, lastReadAt: true },
    }),
    prisma.inboxMessage.findMany({
      where: { shopId: ctx.shopId, conversationId: { in: ids } },
      orderBy: { createdAt: 'desc' },
      distinct: ['conversationId'],
      select: { conversationId: true, body: true, actorKind: true, mediaRef: true, mediaType: true },
    }),
    // El paciente puede estar guardado con otro formato («809-555-0100») que el número
    // con el que escribe por WhatsApp («18095550100»): se busca por todas las variantes.
    prisma.client.findMany({
      where: { shopId: ctx.shopId, phoneNumber: { in: [...variantesDe.keys()] } },
      select: { phoneNumber: true, name: true },
    }),
    prisma.assistantDraft.findMany({
      where: { shopId: ctx.shopId, conversationId: { in: ids }, status: { in: OPEN_DRAFT_STATUSES } },
      select: { conversationId: true },
    }),
  ]);
  const conBorrador = new Set(borradores.map((b) => b.conversationId));

  const porCursor = new Map(cursores.map((c) => [c.conversationId, c.lastReadAt]));
  const porUltimo = new Map(ultimos.map((m) => [m.conversationId, m]));
  const porNombre = new Map(clientes.map((c) => [variantesDe.get(c.phoneNumber) ?? c.phoneNumber, c.name]));

  // Los no leídos de cada conversación, en una sola consulta agrupada.
  const noLeidos = await prisma.inboxMessage.groupBy({
    by: ['conversationId'],
    where: {
      shopId: ctx.shopId,
      conversationId: { in: ids },
      direction: 'inbound',
    },
    _count: { _all: true },
    _max: { createdAt: true },
  });

  const conteoBruto = new Map(
    noLeidos.map((n) => [n.conversationId, { total: n._count._all, ultimo: n._max.createdAt }]),
  );

  // Para las que tienen cursor hay que contar solo lo posterior: `groupBy` no admite un
  // umbral distinto por fila.
  const conCursor = ids.filter((id) => porCursor.has(id));
  const recuentosPrecisos = new Map<string, number>();

  await Promise.all(
    conCursor.map(async (id) => {
      const n = await prisma.inboxMessage.count({
        where: {
          shopId: ctx.shopId,
          conversationId: id,
          direction: 'inbound',
          createdAt: { gt: porCursor.get(id)! },
        },
      });
      recuentosPrecisos.set(id, n);
    }),
  );

  return convs.map((c) => {
    const ultimo = porUltimo.get(c.id);
    const unread = porCursor.has(c.id)
      ? recuentosPrecisos.get(c.id) ?? 0
      : conteoBruto.get(c.id)?.total ?? 0;

    return {
      id: c.id,
      phoneNumber: c.phoneNumber,
      // `null` y no el teléfono: inventar un nombre es peor que no tenerlo.
      clientName: porNombre.get(c.phoneNumber) ?? null,
      whatsappName: c.contactName ?? null,
      controlMode: c.controlMode,
      humanTakerId: c.humanTakerId,
      lastActivityAt: c.lastActivityAt.toISOString(),
      unreadCount: unread,
      preview: ultimo?.body
        ? truncate(ultimo.body, PREVIEW_LENGTH)
        : ultimo?.mediaRef ? attachmentLabel(ultimo.mediaType) : null,
      hasDraft: conBorrador.has(c.id),
    };
  });
}

/**
 * Mensajes de una conversación, del más reciente al más antiguo.
 *
 * Paginación por cursor `(createdAt, id)`. Con `OFFSET`, un mensaje nuevo desplaza la
 * ventana: quien sube por el historial ve uno repetido o se salta otro. El id desempata
 * los que comparten milisegundo, que ocurre al importar.
 */
export async function listMessages(
  prisma: PrismaClient,
  ctx: { shopId: string },
  conversationId: string,
  opts: { cursor?: MessageCursor | null; limit?: number } = {},
): Promise<MessagePage> {
  const limit = Math.min(opts.limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

  const where: Record<string, unknown> = { shopId: ctx.shopId, conversationId };

  if (opts.cursor) {
    const at = new Date(opts.cursor.createdAt);
    where.OR = [
      { createdAt: { lt: at } },
      { createdAt: at, id: { lt: opts.cursor.id } },
    ];
  }

  // Se pide uno de más para saber si hay página siguiente sin un `count` aparte.
  const rows = await prisma.inboxMessage.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];

  return {
    messages: page.map(toMessageView),
    nextCursor:
      hasMore && last
        ? { createdAt: last.createdAt.toISOString(), id: last.id }
        : null,
    hasMore,
  };
}

/** Notas privadas de una conversación. */
export async function listNotes(
  prisma: PrismaClient,
  ctx: { shopId: string },
  conversationId: string,
): Promise<ConversationNoteView[]> {
  const rows = await prisma.conversationNote.findMany({
    where: { shopId: ctx.shopId, conversationId },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  return rows.map((n) => ({
    id: n.id,
    conversationId: n.conversationId,
    authorId: n.authorId,
    body: n.body,
    mentions: n.mentions,
    createdAt: n.createdAt.toISOString(),
  }));
}

/**
 * Marca hasta dónde ha leído una persona.
 *
 * «Leído por recepción», que **no** es «leído en WhatsApp». El plan exige distinguirlos:
 * que alguien abra la conversación no dice nada sobre si el paciente leyó la respuesta.
 */
export async function markRead(
  prisma: PrismaClient,
  ctx: { shopId: string; userId: string },
  conversationId: string,
  lastReadMessageId?: string,
  now: Date = new Date(),
): Promise<void> {
  await prisma.inboxReadCursor.upsert({
    where: {
      shopId_conversationId_userId: {
        shopId: ctx.shopId,
        conversationId,
        userId: ctx.userId,
      },
    },
    update: { lastReadAt: now, lastReadMessageId: lastReadMessageId ?? undefined },
    create: {
      shopId: ctx.shopId,
      conversationId,
      userId: ctx.userId,
      lastReadAt: now,
      lastReadMessageId: lastReadMessageId ?? null,
    },
  });
}

function toMessageView(m: {
  id: string;
  conversationId: string;
  actorKind: string;
  actorId: string | null;
  direction: string;
  body: string | null;
  mediaRef: string | null;
  mediaType: string | null;
  deliveryStatus: string | null;
  failureReason: string | null;
  sentAt: Date | null;
  deliveredAt: Date | null;
  readAt: Date | null;
  createdAt: Date;
}): InboxMessageView {
  return {
    id: m.id,
    conversationId: m.conversationId,
    actorKind: m.actorKind as ActorKind,
    actorId: m.actorId,
    direction: m.direction as MessageDirection,
    body: m.body,
    mediaType: m.mediaType,
    // Se expone si **hay** adjunto, nunca su referencia: la URL del proveedor caduca y
    // deja ver el canal interno. La descarga pasa por una ruta que comprueba permisos.
    hasMedia: !!m.mediaRef,
    deliveryStatus: m.deliveryStatus as DeliveryStatus | null,
    failureReason: m.failureReason,
    sentAt: m.sentAt?.toISOString() ?? null,
    deliveredAt: m.deliveredAt?.toISOString() ?? null,
    readAt: m.readAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}

function truncate(s: string, n: number): string {
  const t = s.trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
}
