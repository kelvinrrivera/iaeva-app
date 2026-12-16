/**
 * POST /api/onboarding/import-site — propone los servicios de la clínica leyendo su web.
 * Solo devuelve la propuesta: la persona la revisa en el alta antes de guardar nada.
 */

import { NextResponse } from 'next/server';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { importServicesFromSite, ImportError } from '@/lib/onboarding/site-import';

export const maxDuration = 60;

export async function POST(request: Request) {
  return withAuth(async (user: AuthenticatedUser) => {
    // Cada importación pide una web y llama al modelo: pocas por minuto bastan.
    const limit = await checkRateLimit(`import-site:${user.id}`, 'auth');
    if (!limit.success) return rateLimitResponse();
    const body = await request.json().catch(() => null);
    if (!body || typeof body.url !== 'string' || body.url.length > 300) {
      return NextResponse.json({ error: 'Escribe la dirección de tu web.' }, { status: 400 });
    }
    try {
      return NextResponse.json(await importServicesFromSite(body.url));
    } catch (e) {
      if (e instanceof ImportError) {
        return NextResponse.json({ error: e.message, code: e.code }, { status: e.code === 'extract_failed' ? 502 : 422 });
      }
      return NextResponse.json({ error: 'No he podido leer esa web.' }, { status: 500 });
    }
  }, request as never);
}
