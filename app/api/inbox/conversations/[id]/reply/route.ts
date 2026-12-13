/**
 * Respuesta humana (T48).
 *
 *   POST /api/inbox/conversations/[id]/reply
 *
 * Todas las comprobaciones viven en `lib/inbox/commands.ts`, no aquí: el plan exige que se
 * apliquen «incluso si se llama directamente a la API», y una comprobación escrita en la
 * ruta se salta llamando a otra ruta.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { db } from '@/lib/database';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { canAccessConversation, REPLY_ROLES } from '@/lib/inbox/permissions';
import { sendHumanReply } from '@/lib/inbox/commands';
import type { TemplateCandidate } from '@/lib/whatsapp/session-window';

const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  NOT_OWNER: 409,
  ALREADY_TAKEN: 409,
  EMPTY_BODY: 400,
  WINDOW_CLOSED: 422,
  CHANNEL_BLOCKED: 503,
  FEATURE_STOPPED: 503,
  CONFLICT: 409,
};

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id } = await params;

    const access = await canAccessConversation(
      prisma, { id: user.id, shopId: user.shopId, role: user.role }, id,
    );
    if (!access.allowed) {
      return NextResponse.json(
        { error: access.code, detail: access.detail },
        { status: STATUS_BY_CODE[access.code] ?? 403 },
      );
    }
    if (!user.role || !REPLY_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    if (
      !body ||
      typeof body.body !== 'string' ||
      typeof body.clientMessageId !== 'string'
    ) {
      return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400 });
    }

    const conv = await db.whatsAppConversation.findUniqueOrThrow({
      where: { id },
      select: { phoneNumber: true },
    });

    // El último entrante decide si la ventana de 24 h sigue abierta.
    const ultimoEntrante = await prisma.inboxMessage.findFirst({
      where: { shopId: access.shopId, conversationId: id, direction: 'inbound' },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });

    const templates: TemplateCandidate[] = (
      await db.whatsAppTemplate.findMany({
        where: { shopId: access.shopId },
        select: {
          name: true, language: true, status: true, purpose: true, category: true,
        },
      })
    ).map((t) => ({
      name: t.name,
      language: t.language,
      status: t.status,
      purpose: t.purpose,
      category: t.category,
    }));

    // Retomar fuera de las 24 h: el texto es el de la plantilla aprobada, no el que mande
    // el navegador, para que la bandeja muestre exactamente lo que recibió el paciente.
    const purpose = typeof body.purpose === 'string' ? body.purpose : undefined;
    let replyBody: string = body.body;
    if (purpose === 'conversation_followup') {
      const t = await db.whatsAppTemplate.findFirst({
        where: { shopId: access.shopId, purpose: 'conversation_followup' },
        select: { bodyText: true },
      });
      if (t?.bodyText) replyBody = t.bodyText;
    }

    const result = await sendHumanReply(
      prisma,
      { shopId: access.shopId, actorId: user.id },
      {
        conversationId: id,
        body: replyBody,
        clientMessageId: body.clientMessageId,
        purpose,
        language: typeof body.language === 'string' ? body.language : undefined,
      },
      {
        lastInboundAt: ultimoEntrante?.createdAt ?? null,
        templates,
        recipient: conv.phoneNumber,
      },
    );

    if (!result.ok) {
      return NextResponse.json(
        { error: result.code, detail: result.detail },
        { status: STATUS_BY_CODE[result.code] ?? 400 },
      );
    }

    return NextResponse.json(result);
  }, request);
}
