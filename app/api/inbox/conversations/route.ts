/**
 * Lista de conversaciones (T45).
 *
 *   GET  /api/inbox/conversations?filter=…&search=…&professional=<id>|none
 *   POST /api/inbox/conversations   → { phone }: abre la de ese paciente, o la crea
 *
 * El filtrado por clínica ocurre en la consulta, no aquí: el plan es explícito en que «el
 * filtrado del navegador no es seguridad», y filtrar en memoria significa que los datos
 * ajenos ya salieron de la base.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { INBOX_ROLES } from '@/lib/inbox/permissions';
import { conversationScope, conversationsByProfessional } from '@/lib/auth/scope';
import { openConversation } from '@/lib/inbox/open';
import { listConversations } from '@/lib/inbox/queries';
import type { ConversationFilter } from '@/lib/inbox/types';

const FILTERS: ReadonlySet<string> = new Set([
  'ai_handling', 'waiting_human', 'mine', 'team', 'needs_approval', 'resolved',
]);

export async function GET(request: NextRequest) {
  return withAuth(async (user: AuthenticatedUser) => {
    if (!user.shopId) {
      return NextResponse.json({ error: 'TENANT_REQUIRED' }, { status: 403 });
    }
    if (!user.role || !INBOX_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const url = new URL(request.url);
    const raw = url.searchParams.get('filter');
    // Un filtro desconocido se ignora en vez de rechazarse: el resultado sin filtro es
    // correcto, y fallar por un parámetro de más rompe enlaces guardados.
    const filter = raw && FILTERS.has(raw) ? (raw as ConversationFilter) : undefined;

    // Un profesional ya recibe solo las suyas: el parámetro no le dice nada de los demás.
    const professional = url.searchParams.get('professional');
    const scope = professional && user.role !== 'PROFESSIONAL'
      ? await conversationsByProfessional(prisma, user.shopId, professional)
      : await conversationScope(prisma, user);

    const conversations = await listConversations(
      prisma,
      { shopId: user.shopId, userId: user.id, scope },
      { filter, search: url.searchParams.get('search') ?? undefined },
    );

    return NextResponse.json({ conversations });
  }, request);
}

export async function POST(request: NextRequest) {
  return withAuth(async (user: AuthenticatedUser) => {
    if (!user.shopId) {
      return NextResponse.json({ error: 'TENANT_REQUIRED' }, { status: 403 });
    }
    if (!user.role || !INBOX_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    if (typeof body?.phone !== 'string' || !body.phone.trim() || body.phone.length > 40) {
      return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400 });
    }

    const result = await openConversation(prisma, { ...user, shopId: user.shopId }, body.phone);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.code, detail: result.detail },
        { status: result.code === 'NOT_FOUND' ? 404 : 422 },
      );
    }
    return NextResponse.json({ id: result.id });
  }, request);
}
