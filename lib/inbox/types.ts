/**
 * Contrato de la bandeja de recepción (T45).
 *
 * Los tipos que comparten servidor, API y navegador. Aquí no hay lógica: está separado
 * para que el cliente pueda importarlos sin arrastrar Prisma.
 */

/** Quién escribió un mensaje. */
export type ActorKind = 'patient' | 'ai' | 'staff' | 'system';

export type MessageDirection = 'inbound' | 'outbound';

/**
 * Estado de entrega.
 *
 * `unknown` es un estado real, no un hueco. Cuando se pierde el ACK de Meta no se sabe si
 * el mensaje llegó; mostrarlo como fallido invita a reenviar algo que quizá ya se entregó,
 * y el paciente recibe el mismo aviso dos veces.
 */
export type DeliveryStatus = 'sent' | 'delivered' | 'read' | 'failed' | 'unknown';

export interface InboxMessageView {
  id: string;
  conversationId: string;
  actorKind: ActorKind;
  /** Quién del equipo lo escribió. Solo con `actorKind: 'staff'`. */
  actorId: string | null;
  direction: MessageDirection;
  body: string | null;
  mediaType: string | null;
  /** `true` si hay adjunto. La descarga pasa por una ruta autorizada aparte. */
  hasMedia: boolean;
  deliveryStatus: DeliveryStatus | null;
  failureReason: string | null;
  /**
   * Marcas del proveedor. **`null` mientras no haya recibo real.** No se afirma entrega ni
   * lectura sin evidencia: un «leído» inventado es una afirmación sobre lo que otra
   * persona hizo.
   */
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface ConversationNoteView {
  id: string;
  conversationId: string;
  authorId: string;
  body: string;
  mentions: string[];
  createdAt: string;
}

/** Filtros de la lista. Corresponden a las pestañas de la interfaz. */
export type ConversationFilter =
  | 'ai_handling'      // la IA está atendiendo
  | 'waiting_human'    // se pidió recepción y nadie ha aceptado
  | 'mine'             // aceptadas por quien mira
  | 'team'             // aceptadas por otra persona
  | 'needs_approval'   // hay una respuesta de la IA sin aprobar
  | 'resolved';

export interface ConversationListItem {
  id: string;
  phoneNumber: string;
  /** Nombre conocido, o `null`. Nunca se inventa. */
  clientName: string | null;
  /** Nombre de perfil de WhatsApp (lo elige el contacto). Solo para mostrar. */
  whatsappName: string | null;
  controlMode: string;
  /** Quién la tiene aceptada. */
  humanTakerId: string | null;
  lastActivityAt: string;
  /** Mensajes sin leer **por esta persona**, no por el paciente. */
  unreadCount: number;
  /** Extracto del último mensaje, recortado. */
  preview: string | null;
  /** Hay una respuesta del asistente esperando aprobación. */
  hasDraft: boolean;
}

/** Respuesta del asistente a la espera de aprobación. */
export interface DraftView {
  id: string;
  body: string;
  /** Lo que se hará en la agenda al aprobar, en palabras. */
  actions: string[];
  /** Lo que proponía el borrador anterior y este ya no incluye. */
  dropped: string[];
  /** Opciones que verá el paciente (botones o lista). */
  options: string[];
  /** Límite de caracteres del texto. */
  maxLength: number;
  failureReason: string | null;
  /** Se quedó a medio enviar: no se sabe si el paciente lo recibió. */
  uncertain: boolean;
  createdAt: string;
}

/**
 * Cursor de paginación.
 *
 * `(createdAt, id)` y no un desplazamiento numérico: con `OFFSET`, un mensaje nuevo
 * desplaza la ventana y la persona que sube por el historial ve repetido o se salta uno.
 */
export interface MessageCursor {
  createdAt: string;
  id: string;
}

export interface MessagePage {
  messages: InboxMessageView[];
  /** Cursor para pedir los anteriores. `null` si es el principio. */
  nextCursor: MessageCursor | null;
  hasMore: boolean;
}

/** Codifica un cursor para viajar por URL. */
export function encodeCursor(c: MessageCursor): string {
  return Buffer.from(`${c.createdAt}|${c.id}`).toString('base64url');
}

/**
 * Descodifica un cursor.
 *
 * Devuelve `null` ante cualquier cosa que no encaje. Un cursor manipulado **no** se
 * interpreta a medias: se ignora y se sirve la primera página, que es un resultado
 * correcto. Adivinar la intención de un valor corrupto es cómo se cuelan consultas.
 */
export function decodeCursor(raw: string | null | undefined): MessageCursor | null {
  if (!raw) return null;
  try {
    const [createdAt, id] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
    if (!createdAt || !id) return null;
    if (Number.isNaN(new Date(createdAt).getTime())) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}
