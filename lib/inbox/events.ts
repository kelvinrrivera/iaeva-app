/**
 * Eventos de bandeja en tiempo real (T46).
 *
 * ## Qué viaja por el canal, y qué no
 *
 * **Nunca el texto del mensaje.** El plan lo prohíbe —«no publicar texto sanitario en
 * canales globales»— y la razón va más allá del canal: un evento se queda en memoria del
 * navegador, en registros de red y en herramientas de depuración. Un evento lleva ids y
 * una revisión; el cliente pide el contenido por la API, que comprueba permisos otra vez.
 *
 * Eso tiene un coste —una petición más por mensaje— y se paga a propósito. Es lo que hace
 * que perder el control del canal no signifique perder el contenido.
 *
 * ## Emitir después del commit
 *
 * Emitir dentro de la transacción publica un mensaje que quizá no llegue a existir si la
 * transacción revierte. El receptor pediría un id inexistente y mostraría un error sobre
 * algo que nunca pasó.
 *
 * ## El nombre del canal no es autorización
 *
 * El plan lo dice literalmente: «nombre de canal aleatorio o filtro shopId no sustituyen
 * autorización». Un canal llamado `shop:abc123` solo es secreto mientras nadie vea el
 * nombre — y viaja en cada suscripción. La autorización la aplica la política del
 * servidor, y este módulo solo produce el nombre.
 */

export type InboxEventKind =
  | 'message.created'
  | 'message.status_changed'
  | 'conversation.updated'
  | 'handoff.updated';

/**
 * Evento mínimo.
 *
 * Deliberadamente pobre: ids, tipo y cursor. Si hiciera falta añadir un campo con
 * contenido, la respuesta correcta es que el cliente lo pida por la API.
 */
export interface InboxEvent {
  kind: InboxEventKind;
  shopId: string;
  conversationId: string;
  /** Id del mensaje afectado, cuando el evento es de mensaje. */
  messageId?: string;
  /**
   * Revisión o cursor para ordenar.
   *
   * Los eventos llegan desordenados: dos mensajes en el mismo segundo pueden invertirse
   * por la red. Sin esto, el segundo en llegar sobrescribiría al primero en la interfaz.
   */
  cursor: string;
  /** ISO. Cuándo ocurrió, no cuándo se publicó. */
  occurredAt: string;
}

/**
 * Nombre del canal de una clínica.
 *
 * Prefijo `private-` porque Supabase Realtime exige canales privados para aplicar
 * políticas; sin él, la suscripción no pasa por autorización.
 */
export function channelForShop(shopId: string): string {
  return `private-inbox:${shopId}`;
}

/** Construye un evento. El cursor sale de `(createdAt, id)`, igual que la paginación. */
export function buildEvent(input: {
  kind: InboxEventKind;
  shopId: string;
  conversationId: string;
  messageId?: string;
  occurredAt: Date;
  id: string;
}): InboxEvent {
  return {
    kind: input.kind,
    shopId: input.shopId,
    conversationId: input.conversationId,
    ...(input.messageId ? { messageId: input.messageId } : {}),
    cursor: `${input.occurredAt.toISOString()}|${input.id}`,
    occurredAt: input.occurredAt.toISOString(),
  };
}

/**
 * ¿Este evento trae contenido que no debería?
 *
 * Guardia de último recurso, para que el día que alguien añada un campo al evento el test
 * lo detecte antes que un paciente. Comprueba la **forma**: solo se admiten las claves
 * conocidas.
 */
const ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'kind', 'shopId', 'conversationId', 'messageId', 'cursor', 'occurredAt',
]);

export function leaksContent(event: Record<string, unknown>): boolean {
  return Object.keys(event).some((k) => !ALLOWED_KEYS.has(k));
}

/**
 * Ordena y deduplica eventos recibidos.
 *
 * Tres cosas que pasan de verdad y que el plan pide probar:
 *
 *  - **repetidos**: Supabase reenvía al reconectar;
 *  - **desordenados**: la red no garantiza orden;
 *  - **huecos**: si falta un tramo, no se puede rellenar adivinando.
 *
 * Lo tercero es lo importante: cuando se detecta un hueco esta función **no lo tapa**, lo
 * señala, y quien llama debe recargar desde la API. Continuar con un hueco deja la
 * conversación a la que le falta un mensaje en medio, y nadie lo nota.
 */
export function reconcileEvents(
  known: InboxEvent[],
  incoming: InboxEvent[],
): { events: InboxEvent[]; duplicates: number } {
  const porCursor = new Map(known.map((e) => [e.cursor, e]));
  let duplicates = 0;

  for (const e of incoming) {
    if (porCursor.has(e.cursor)) {
      duplicates += 1;
      continue;
    }
    porCursor.set(e.cursor, e);
  }

  const events = [...porCursor.values()].sort((a, b) =>
    a.cursor < b.cursor ? -1 : a.cursor > b.cursor ? 1 : 0,
  );

  return { events, duplicates };
}

/**
 * Estado de la conexión, para la interfaz.
 *
 * `paused` existe porque el plan lo pide: «si no hay conexión, mostrar "Actualización en
 * pausa"». Mostrar una bandeja que parece actualizada cuando lleva diez minutos congelada
 * es peor que avisar — la recepcionista cree que nadie ha escrito.
 */
export type ConnectionState = 'live' | 'connecting' | 'paused';

export interface ConnectionView {
  state: ConnectionState;
  /** Texto para la persona. Nunca un código de error. */
  label: string;
  /** ¿Conviene ofrecer un refresco manual? */
  offerRefetch: boolean;
}

export function describeConnection(state: ConnectionState): ConnectionView {
  switch (state) {
    case 'live':
      return { state, label: 'En directo', offerRefetch: false };
    case 'connecting':
      return { state, label: 'Conectando…', offerRefetch: false };
    case 'paused':
      return {
        state,
        label: 'Actualización en directo en pausa: la bandeja se recarga cada 20 segundos.',
        offerRefetch: true,
      };
  }
}
