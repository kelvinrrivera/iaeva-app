/**
 * Mensajes de una conversación (T45).
 *
 *   GET  /api/inbox/conversations/[id]/messages?cursor=…
 *   POST /api/inbox/conversations/[id]/messages   → marcar leído
 *
 * **Un conversationId conocido no autoriza acceso.** `canAccessConversation` relee la
 * conversación filtrando por la clínica de la sesión, y devuelve `NOT_FOUND` tanto si no
 * existe como si es de otra: distinguirlas convertiría la ruta en un detector de
 * conversaciones ajenas.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { canAccessConversation } from '@/lib/inbox/permissions';
import { listMessages, markRead } from '@/lib/inbox/queries';
import { decodeCursor } from '@/lib/inbox/types';

const STATUS_BY_CODE: Record<string, number> = {
  NO_TENANT: 403,
  ROLE_FORBIDDEN: 403,
  NOT_FOUND: 404,
  NOT_OWNER: 409,
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id } = await params;

    const access = await canAccessConversation(
      prisma,
      { id: user.id, shopId: user.shopId, role: user.role },
      id,
    );
    if (!access.allowed) {
      return NextResponse.json(
        { error: access.code, detail: access.detail },
        { status: STATUS_BY_CODE[access.code] ?? 403 },
      );
    }

    const url = new URL(request.url);
    const page = await listMessages(
      prisma,
      { shopId: access.shopId },
      access.conversationId,
      // Un cursor corrupto se ignora y se sirve la primera página, que es un resultado
      // correcto. Adivinar la intención de un valor manipulado es cómo se cuelan consultas.
      { cursor: decodeCursor(url.searchParams.get('cursor')) },
    );

    return NextResponse.json(page);
  }, request);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id } = await params;

    const access = await canAccessConversation(
      prisma,
      { id: user.id, shopId: user.shopId, role: user.role },
      id,
    );
    if (!access.allowed) {
      return NextResponse.json(
        { error: access.code, detail: access.detail },
        { status: STATUS_BY_CODE[access.code] ?? 403 },
      );
    }

    const body = await request.json().catch(() => ({}));

    // «Leído por recepción», que no es «leído en WhatsApp».
    await markRead(
      prisma,
      { shopId: access.shopId, userId: user.id },
      access.conversationId,
      typeof body?.lastReadMessageId === 'string' ? body.lastReadMessageId : undefined,
    );

    return NextResponse.json({ ok: true });
  }, request);
}
