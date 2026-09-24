/**
 * Publicación de eventos de bandeja (T46).
 *
 * Se llama **después del commit**, nunca dentro de la transacción. Emitir dentro publica
 * un mensaje que quizá no llegue a existir si la transacción revierte: el receptor pediría
 * un id inexistente y mostraría un error sobre algo que nunca pasó.
 *
 * Publicar usa la credencial del **servidor**. El navegador solo escucha; no hay política
 * de INSERT para `authenticated`, así que un cliente no puede inyectar eventos falsos en
 * el canal de su propia clínica.
 *
 * **Nunca bloquea.** Un fallo al publicar deja la bandeja sin refresco automático, y eso
 * se resuelve recargando. Impedir que se guarde un mensaje porque no se pudo avisar sería
 * perder el trabajo por no poder anunciarlo.
 */

import { createClient } from '@supabase/supabase-js';
import { channelForShop, buildEvent, type InboxEventKind } from './events';

let cached: ReturnType<typeof createClient> | null = null;

/**
 * Cliente de servidor.
 *
 * Aquí sí se usa la service-role, porque esto **corre en el servidor**. Lo que el plan
 * prohíbe es enviarla al navegador; publicar desde el servidor es su uso legítimo.
 */
function serverClient() {
  if (cached) return cached;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;

  cached = createClient(url, key, { auth: { persistSession: false } });
  return cached;
}

export interface PublishInput {
  kind: InboxEventKind;
  shopId: string;
  conversationId: string;
  messageId?: string;
  occurredAt: Date;
  /** Id de la entidad que cambió, para el cursor. */
  id: string;
}

/**
 * Publica un evento.
 *
 * Devuelve `false` si no se pudo, sin lanzar. Quien llama ya terminó su trabajo; esto es
 * un aviso, no parte de la operación.
 */
export async function publishInboxEvent(input: PublishInput): Promise<boolean> {
  const client = serverClient();
  if (!client) return false;

  const event = buildEvent(input);

  try {
    const channel = client.channel(channelForShop(input.shopId), {
      config: { private: true },
    });

    await channel.send({ type: 'broadcast', event: 'inbox', payload: event });
    await client.removeChannel(channel);
    return true;
  } catch {
    // Sin refresco automático; la bandeja sigue funcionando por recarga.
    return false;
  }
}
