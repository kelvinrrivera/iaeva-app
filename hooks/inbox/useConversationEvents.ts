/**
 * Suscripción a eventos de bandeja (T46).
 *
 * ## Lo que este hook no hace
 *
 * **No recibe contenido.** Los eventos traen ids; el texto se pide por la API, que vuelve
 * a comprobar permisos. Si el canal se viera comprometido, lo que se filtraría es que
 * hubo un mensaje, no qué decía.
 *
 * **No usa la service-role key.** El plan lo prohíbe expresamente y la razón es
 * definitiva: esa clave ignora toda política de la base. En el navegador equivale a
 * publicar la base entera. El cliente se crea con la clave anónima y la sesión del
 * usuario, que es lo que las políticas evalúan.
 *
 * ## Reconexión
 *
 * Al recuperar la conexión no se asume que no pasó nada: se recarga desde el cursor. Un
 * evento perdido durante la caída no vuelve, y la alternativa —seguir como si nada— deja
 * la bandeja a la que le falta un mensaje sin que nadie lo note.
 */

'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';
import {
  channelForShop,
  reconcileEvents,
  describeConnection,
  type InboxEvent,
  type ConnectionState,
  type ConnectionView,
} from '@/lib/inbox/events';

export interface UseConversationEventsResult {
  events: InboxEvent[];
  connection: ConnectionView;
  /** Recarga desde la API. Se ofrece cuando la conexión estuvo en pausa. */
  refetch: () => void;
  /** Aumenta cuando hubo que recargar: permite a la página recargar sus datos. */
  refetchToken: number;
}

/** ¿Hay configuración para conectar a Realtime? Se puede saber en el primer render. */
function hasRealtimeConfig(): boolean {
  return !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
}

export function useConversationEvents(shopId: string | null): UseConversationEventsResult {
  const [events, setEvents] = useState<InboxEvent[]>([]);
  // El estado inicial se **deriva**, no se corrige después con un efecto: si falta
  // configuración eso ya se sabe en el primer render, y arrancar en `connecting` para
  // pasar a `paused` acto seguido muestra un «Conectando…» que nunca va a conectar.
  const [state, setState] = useState<ConnectionState>(
    hasRealtimeConfig() ? 'connecting' : 'paused',
  );
  const [refetchToken, setRefetchToken] = useState(0);

  // En una ref y no en el estado: el callback de Supabase se registra una vez y
  // capturaría un valor obsoleto si leyera del estado.
  const eventsRef = useRef<InboxEvent[]>([]);

  // ¿Veníamos de una caída? Mismo motivo: el callback no ve el estado actualizado.
  const estabaCaido = useRef(false);

  const refetch = useCallback(() => {
    setRefetchToken((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!shopId) return;

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    // Clave anónima. **Nunca la service-role**: ignora toda política de la base.
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    // Sin configuración no se finge tiempo real. El estado ya arrancó en `paused`
    // (ver arriba), así que aquí solo hay que no suscribirse.
    if (!url || !anon) return;

    const supabase = createClient(url, anon);
    const channel = supabase.channel(channelForShop(shopId), {
      config: { private: true },
    });

    channel
      .on('broadcast', { event: 'inbox' }, (payload) => {
        const incoming = payload?.payload as InboxEvent | undefined;
        if (!incoming?.cursor) return;

        const { events: merged } = reconcileEvents(eventsRef.current, [incoming]);
        eventsRef.current = merged;
        setEvents(merged);
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          // Si veníamos de una caída hay que recargar: lo ocurrido durante el corte no se
          // reenvía. El aviso se lee de una ref, no del estado, por dos motivos: el
          // updater de `setState` debe ser puro —React puede ejecutarlo dos veces— y
          // meter ahí un `setRefetchToken` lo convertía en un efecto secundario.
          if (estabaCaido.current) {
            estabaCaido.current = false;
            setRefetchToken((n) => n + 1);
          }
          setState('live');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          estabaCaido.current = true;
          setState('paused');
        }
      });

    return () => {
      // Al desmontar —logout, cambio de clínica— se limpia todo. Dejar el canal abierto
      // mantendría eventos de una clínica que ya no es la activa.
      supabase.removeChannel(channel);
      eventsRef.current = [];
      setEvents([]);
    };
  }, [shopId]);

  // Si el canal no llega a conectar en 10 s se deja de prometer «Conectando…».
  useEffect(() => {
    if (state !== 'connecting') return;
    const t = setTimeout(() => {
      estabaCaido.current = true;
      setState((s) => (s === 'connecting' ? 'paused' : s));
    }, 10_000);
    return () => clearTimeout(t);
  }, [state]);

  // Sin tiempo real, la bandeja se recarga sola: nadie debe tener que pulsar
  // «actualizar» para ver que un paciente escribió.
  useEffect(() => {
    if (!shopId || state === 'live') return;
    const t = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setRefetchToken((n) => n + 1);
      }
    }, 20_000);
    return () => clearInterval(t);
  }, [shopId, state]);

  return {
    events,
    connection: describeConnection(state),
    refetch,
    refetchToken,
  };
}
