/**
 * Control de la conversación (T48).
 *
 *   POST /api/inbox/conversations/[id]/assignment
 *   { action: 'accept' | 'transfer' | 'return_to_bot', toUserId? }
 *
 * Devolver a la IA es **explícito**. El plan lo pide así: una conversación que vuelve sola
 * mientras la recepcionista redacta produce dos interlocutores a la vez.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { canAccessConversation, canAssign } from '@/lib/inbox/permissions';
import { acceptConversation, transferConversation, returnToBot } from '@/lib/inbox/commands';

const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  NOT_OWNER: 409,
  ALREADY_TAKEN: 409,
  CONFLICT: 409,
};

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id } = await params;
    const actor = { id: user.id, shopId: user.shopId, role: user.role };

    const access = await canAccessConversation(prisma, actor, id);
    if (!access.allowed) {
      return NextResponse.json(
        { error: access.code, detail: access.detail },
        { status: STATUS_BY_CODE[access.code] ?? 403 },
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body.action !== 'string') {
      return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400 });
    }

    const ctx = { shopId: access.shopId, actorId: user.id };

    if (body.action === 'accept') {
      const r = await acceptConversation(prisma, ctx, id);
      return r.ok
        ? NextResponse.json(r)
        : NextResponse.json(
            { error: r.code, detail: r.detail },
            { status: STATUS_BY_CODE[r.code] ?? 400 },
          );
    }

    if (body.action === 'transfer') {
      if (typeof body.toUserId !== 'string') {
        return NextResponse.json({ error: 'TARGET_REQUIRED' }, { status: 400 });
      }

      const r = await transferConversation(prisma, ctx, id, body.toUserId, {
        // Solo quien tiene permiso de reasignación puede mover una conversación ajena.
        force: canAssign(actor),
      });

      return r.ok
        ? NextResponse.json(r)
        : NextResponse.json(
            { error: r.code, detail: r.detail },
            { status: STATUS_BY_CODE[r.code] ?? 400 },
          );
    }

    if (body.action === 'return_to_bot') {
      const r = await returnToBot(prisma, ctx, id, { force: canAssign(actor) });
      return r.ok
        ? NextResponse.json(r)
        : NextResponse.json(
            { error: r.code, detail: r.detail },
            { status: STATUS_BY_CODE[r.code] ?? 400 },
          );
    }

    return NextResponse.json({ error: 'UNKNOWN_ACTION' }, { status: 400 });
  }, request);
}
