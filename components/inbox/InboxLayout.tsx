/**
 * Estructura de tres columnas (T47).
 *
 * En escritorio: lista, conversación, contexto. En móvil, una sola columna con navegación
 * — una recepción con tableta usa esta pantalla de pie, y tres columnas de 320 px no caben
 * en 390.
 *
 * La selección vive en la URL (`?c=<id>`), no en el estado: así se puede enviar un enlace
 * a un compañero y recargar sin perder dónde se estaba.
 */

'use client';

import { ArrowLeft, WifiOff, RefreshCw } from 'lucide-react';
import type { ConnectionView } from '@/lib/inbox/events';

interface Props {
  list: React.ReactNode;
  thread: React.ReactNode;
  context: React.ReactNode;
  /** `null` en móvil significa que se ve la lista. */
  selectedId: string | null;
  onBack: () => void;
  connection: ConnectionView;
  onRefetch: () => void;
}

export default function InboxLayout({
  list, thread, context, selectedId, onBack, connection, onRefetch,
}: Props) {
  return (
    <div className="flex flex-col h-[calc(100vh-4rem)]">
      {connection.state !== 'live' && (
        <div
          className="flex items-center justify-between gap-3 bg-amber-50 border-b border-amber-200 px-4 py-2"
          role="status"
        >
          <span className="flex items-center gap-2 text-sm text-amber-900">
            <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
            {connection.label}
          </span>
          {connection.offerRefetch && (
            <button
              onClick={onRefetch}
              className="flex items-center gap-1.5 text-xs font-medium text-amber-900 hover:text-amber-950 underline"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Actualizar
            </button>
          )}
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        <div
          className={`${selectedId ? 'hidden md:flex' : 'flex'} flex-col w-full md:w-80 shrink-0`}
        >
          {list}
        </div>

        <div className={`${selectedId ? 'flex' : 'hidden md:flex'} flex-col flex-1 min-w-0`}>
          {selectedId ? (
            <>
              <button
                onClick={onBack}
                className="md:hidden flex items-center gap-1.5 px-3 py-2 text-sm text-gray-600 border-b border-gray-200 bg-white"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                Conversaciones
              </button>
              {thread}
            </>
          ) : (
            <div className="hidden md:flex flex-1 items-center justify-center text-sm text-gray-500">
              Elige una conversación para verla.
            </div>
          )}
        </div>

        {/* El contexto se oculta por debajo de xl: en una pantalla estrecha compite con
            el hilo, que es lo que se está leyendo. */}
        {selectedId && <div className="hidden xl:block w-72 shrink-0">{context}</div>}
      </div>
    </div>
  );
}
