/**
 * Status endpoint for Facebook Data Deletion requests.
 *
 * Meta polls this URL to verify a deletion request was processed.
 * Returns the confirmation code and user id from the original request.
 *
 * Reference: https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback
 */

import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { getDeletionRequestStatus } from '@/lib/privacy/requests';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');

  if (!code) {
    return NextResponse.json({ error: 'Missing confirmation code' }, { status: 400 });
  }

  // PRIV-02 / DEF-017: el estado refleja trabajo real.
  //
  // Antes esta ruta devolvía `status: 'processed'` para CUALQUIER código, incluido uno
  // inventado: bastaba llamar con una cadena al azar para recibir una confirmación de
  // borrado. Ahora se consulta la solicitud persistida.
  const deletionRequest = await getDeletionRequestStatus(db, code);

  if (!deletionRequest) {
    // Un código desconocido no se confirma. 404 y sin detalles: la respuesta no debe
    // permitir sondear qué códigos existen.
    return NextResponse.json({ error: 'Unknown confirmation code' }, { status: 404 });
  }

  return NextResponse.json({
    // Meta espera un campo `status`. Se expone el real, no uno fijo.
    status: deletionRequest.status,
    confirmation_code: code,
    // El identificador externo NO se devuelve: el código es público y la respuesta no
    // debe revelar a quién pertenece la solicitud.
    received_at: deletionRequest.createdAt.toISOString(),
    completed_at: deletionRequest.completedAt?.toISOString() ?? null,
  });
}
