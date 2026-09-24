/**
 * Hilo de conversación (T47).
 *
 * ## Los mensajes nuevos no roban el foco
 *
 * El plan lo pide expresamente: «los mensajes entrantes no roban foco ni desplazan al
 * usuario que lee historial».
 *
 * Es un detalle que parece menor y no lo es. Una recepcionista buscando lo que se le dijo
 * a un paciente hace dos semanas pierde su sitio cada vez que llega un mensaje nuevo, y en
 * una clínica con tráfico eso es cada pocos segundos. Se vuelve imposible leer.
 *
 * La regla: solo se baja automáticamente si ya estaba abajo. Si no, aparece un aviso de
 * «hay mensajes nuevos» que se pulsa cuando se quiere.
 */

'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { ArrowDown, Loader2 } from 'lucide-react';
import MessageBubble from './MessageBubble';
import type { InboxMessageView } from '@/lib/inbox/types';

interface Props {
  messages: InboxMessageView[];
  loadingMore: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  authorNames?: Record<string, string>;
  locale?: string;
}

/** Margen para considerar que alguien «está abajo». Un par de líneas de holgura. */
const BOTTOM_THRESHOLD = 80;

export default function ConversationThread({
  messages, loadingMore, hasMore, onLoadMore, authorNames = {}, locale = 'es',
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [pendingBelow, setPendingBelow] = useState(0);

  const ultimoConocido = useRef<string | null>(null);

  /**
   * Baja del todo. **Solo toca el DOM**: no actualiza estado.
   *
   * Separado a propósito. Cuando lo llamaba un efecto, el `setPendingBelow(0)` de dentro
   * disparaba un render encadenado; quien limpia el contador es quien sabe si hace falta.
   */
  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, []);

  /** Bajar por decisión de la persona: además de mover, descarta el aviso. */
  const jumpToLatest = useCallback(() => {
    scrollToBottom();
    setPendingBelow(0);
  }, [scrollToBottom]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;

    const distancia = el.scrollHeight - el.scrollTop - el.clientHeight;
    const abajo = distancia < BOTTOM_THRESHOLD;
    setAtBottom(abajo);
    if (abajo) setPendingBelow(0);

    // Cargar historial al llegar arriba. Se preserva la posición midiendo antes y
    // después: sin esto, insertar 30 mensajes arriba lanza la vista al principio.
    if (el.scrollTop < 100 && hasMore && !loadingMore) {
      const alturaPrevia = el.scrollHeight;
      onLoadMore();
      requestAnimationFrame(() => {
        const nuevo = scrollRef.current;
        if (nuevo) nuevo.scrollTop = nuevo.scrollHeight - alturaPrevia;
      });
    }
  }, [hasMore, loadingMore, onLoadMore]);

  useEffect(() => {
    const ultimo = messages[messages.length - 1];
    if (!ultimo) return;

    const esNuevo = ultimo.id !== ultimoConocido.current;
    ultimoConocido.current = ultimo.id;
    if (!esNuevo) return;

    if (atBottom) {
      scrollToBottom();
      return;
    }

    // Ver la nota de cabecera: no se mueve a quien está leyendo.
    //
    // El incremento va en un microtask y no directo en el efecto. Llamar a `setState`
    // de forma síncrona aquí encadena un render dentro del render, y con mensajes
    // llegando seguidos eso se acumula hasta hacer perceptible el parpadeo justo
    // mientras alguien intenta leer — que es lo contrario de lo que busca esta rama.
    queueMicrotask(() => setPendingBelow((n) => n + 1));
  }, [messages, atBottom, scrollToBottom]);

  return (
    <div className="relative flex-1 min-h-0">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="h-full overflow-y-auto px-4 py-3 bg-gray-50"
        role="log"
        aria-live="polite"
        aria-label="Mensajes de la conversación"
      >
        {hasMore && (
          <div className="flex justify-center py-2">
            {loadingMore ? (
              <Loader2 className="w-4 h-4 animate-spin text-gray-400" aria-label="Cargando" />
            ) : (
              <button
                onClick={onLoadMore}
                className="text-xs text-gray-500 hover:text-gray-700 underline"
              >
                Ver mensajes anteriores
              </button>
            )}
          </div>
        )}

        {messages.length === 0 && !loadingMore && (
          <p className="text-center text-sm text-gray-500 py-8">
            No hay mensajes en esta conversación.
          </p>
        )}

        {messages.map((m) => (
          <MessageBubble
            key={m.id}
            message={m}
            authorName={m.actorId ? authorNames[m.actorId] : null}
            locale={locale}
          />
        ))}
      </div>

      {pendingBelow > 0 && (
        <button
          onClick={jumpToLatest}
          className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-emerald-600 text-white text-xs font-medium rounded-full px-3 py-1.5 shadow-lg hover:bg-emerald-700"
        >
          <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
          {pendingBelow === 1 ? '1 mensaje nuevo' : `${pendingBelow} mensajes nuevos`}
        </button>
      )}
    </div>
  );
}
