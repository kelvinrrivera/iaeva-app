/**
 * GET /api/auth/memberships — clínicas entre las que la persona puede elegir (T04-c).
 *
 * Alimenta el selector de clínica del dashboard.
 *
 * **Por qué no usa `withAuth`:** desde T04-b, `requireAuth` devuelve `shopId: null` cuando
 * hay varias membresías activas y el cliente no ha indicado cuál quiere (cabecera
 * `x-iaeva-shop-id`). Este endpoint se consulta precisamente en ese estado — para saber
 * entre cuáles elegir — así que no puede exigir un tenant ya resuelto: sería un bloqueo
 * circular.
 *
 * Solo requiere **sesión válida**, y devuelve exclusivamente las clínicas de esa persona.
 */

import { NextResponse } from 'next/server';
import { createRouteHandlerClient } from '@/lib/supabase/server';
import { db } from '@/lib/database';
import { listActiveMemberships } from '@/lib/tenancy/context';

export async function GET() {
  const supabase = await createRouteHandlerClient();
  const { data: { user }, error } = await supabase.auth.getUser();

  if (error || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const memberships = await listActiveMemberships(db, user.id);

  return NextResponse.json(
    {
      memberships,
      // El cliente necesita saber si debe pedir una elección explícita antes de operar.
      selectionRequired: memberships.length > 1,
    },
    // Datos por sesión: no deben quedar en cachés intermedias.
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
