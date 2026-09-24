/**
 * Comprobación de autorización de Realtime (T46).
 *
 * `realtime.messages` pertenece a `supabase_realtime_admin`, así que la política **no** se
 * puede crear por migración. Eso deja una posibilidad peligrosa: desplegar la bandeja en
 * vivo con el canal sin proteger y no enterarse.
 *
 * El plan no deja elegir: «autorizar suscripción por sesión y scope; canales privados y
 * políticas comprobadas». «Comprobadas» es esto.
 *
 * **Falla cerrado.** Si no se puede verificar que la política existe, el tiempo real se
 * queda apagado y la bandeja funciona por recarga manual. Una bandeja un poco más lenta es
 * un inconveniente; un canal donde una clínica escucha las conversaciones de otra es una
 * brecha.
 */

import type { PrismaClient } from '@prisma/client';

/** Nombre de la política que autoriza la suscripción. */
export const INBOX_POLICY_NAME = 'inbox_channel_read';

export interface RealtimeReadiness {
  /** ¿Se puede habilitar el tiempo real? */
  enabled: boolean;
  reason?: string;
  /** Qué hacer, cuando no se puede. */
  action?: string;
}

/**
 * ¿Está el canal protegido?
 *
 * Se consulta `pg_policies` directamente: es la única fuente que dice si la política
 * existe de verdad. Una variable de entorno diciendo «sí, está puesta» solo dice que
 * alguien la escribió.
 */
export async function checkRealtimeAuthorization(
  prisma: PrismaClient,
): Promise<RealtimeReadiness> {
  try {
    const rows = await prisma.$queryRaw<Array<{ count: bigint | number }>>`
      SELECT COUNT(*)::bigint AS count
      FROM pg_policies
      WHERE schemaname = 'realtime'
        AND tablename = 'messages'
        AND policyname = ${INBOX_POLICY_NAME}
    `;

    // `Number()` y no un literal BigInt: el target de TypeScript es anterior a ES2020.
    const existe = Number(rows[0]?.count ?? 0) > 0;

    if (!existe) {
      return {
        enabled: false,
        reason:
          'El canal de tiempo real no tiene política de autorización, así que cualquiera ' +
          'con la clave pública podría escuchar las conversaciones de cualquier clínica.',
        action:
          'Aplica el SQL de docs/production/REALTIME-AUTHORIZATION.md desde el panel de ' +
          'Supabase (SQL Editor). La bandeja funciona mientras tanto, sin actualización ' +
          'automática.',
      };
    }

    return { enabled: true };
  } catch (e) {
    // No se pudo comprobar. Ver la nota de cabecera: falla cerrado.
    return {
      enabled: false,
      reason: `No se pudo verificar la autorización del canal: ${
        e instanceof Error ? e.message : 'error desconocido'
      }.`,
      action: 'El tiempo real queda deshabilitado hasta poder comprobarlo.',
    };
  }
}
