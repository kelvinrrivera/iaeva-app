/**
 * Respuesta del asistente a la espera de aprobación.
 *
 *   GET  /api/inbox/conversations/[id]/draft   → { draft } (o null)
 *   POST /api/inbox/conversations/[id]/draft   → { action: 'approve' | 'discard', draftId, body? }
 *
 * Las reglas viven en `lib/inbox/drafts.ts`.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { canAccessConversation, canReplyToConversation } from '@/lib/inbox/permissions';
import { approveDraft, discardDraft, getOpenDraft, type DraftError } from '@/lib/inbox/drafts';

type Params = { params: Promise<{ id: string }> };

const STATUS: Record<DraftError, number> = {
  NOT_FOUND: 404,
  NOT_OWNER: 409,
  CONFLICT: 409,
  INVALID_BODY: 400,
  WINDOW_CLOSED: 422,
  ACTION_FAILED: 409,
  SEND_FAILED: 502,
  CHANNEL_BLOCKED: 503,
  FEATURE_STOPPED: 503,
};

const bodySchema = z.object({
  action: z.enum(['approve', 'discard']),
  draftId: z.string().min(1),
  body: z.string().max(4096).optional(),
});

const denied = (a: { code: string; detail: string }) =>
  NextResponse.json({ error: a.code, detail: a.detail }, {
    status: a.code === 'NOT_FOUND' ? 404 : a.code === 'NOT_OWNER' ? 409 : 403,
  });

export async function GET(request: NextRequest, { params }: Params) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id } = await params;
    const access = await canAccessConversation(prisma, { id: user.id, shopId: user.shopId, role: user.role }, id);
    if (!access.allowed) return denied(access);
    return NextResponse.json({ draft: await getOpenDraft(prisma, access.shopId, id) });
  }, request);
}

export async function POST(request: NextRequest, { params }: Params) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id } = await params;
    const access = await canReplyToConversation(prisma, { id: user.id, shopId: user.shopId, role: user.role }, id);
    if (!access.allowed) return denied(access);

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400 });
    const { action, draftId, body } = parsed.data;

    // El borrador tiene que ser de la conversación cuyo permiso se acaba de comprobar.
    const own = await prisma.assistantDraft.findFirst({
      where: { id: draftId, conversationId: id, shopId: access.shopId }, select: { id: true },
    });
    if (!own) return NextResponse.json({ error: 'NOT_FOUND', detail: 'Este borrador no existe.' }, { status: 404 });

    const ctx = { shopId: access.shopId, actorId: user.id };
    const result = action === 'approve'
      ? await approveDraft(prisma, ctx, draftId, { body })
      : await discardDraft(prisma, ctx, draftId);
    if (!result.ok) {
      return NextResponse.json({ error: result.code, detail: result.detail }, { status: STATUS[result.code] });
    }
    return NextResponse.json({ ok: true });
  }, request);
}
