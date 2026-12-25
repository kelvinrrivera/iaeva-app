/**
 * Respuesta humana (T48).
 *
 *   POST /api/inbox/conversations/[id]/reply
 *
 * JSON para texto; `multipart/form-data` (`file`, `body`, `clientMessageId`, `voice`) para
 * enviar un archivo o una nota de voz.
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
import { sendHumanReply, type ReplyAttachment } from '@/lib/inbox/commands';
import { MAX_ATTACHMENT_BYTES, cleanFilename, identifyFile } from '@/lib/inbox/attachment';
import { deliverReply } from '@/lib/inbox/deliver';
import { uploadMedia } from '@/lib/whatsapp/media-send';
import type { TemplateCandidate } from '@/lib/whatsapp/session-window';

/** Subir un archivo a WhatsApp y enviarlo puede tardar más que un texto. */
export const maxDuration = 120;

const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  NOT_OWNER: 409,
  ALREADY_TAKEN: 409,
  EMPTY_BODY: 400,
  WINDOW_CLOSED: 422,
  CHANNEL_BLOCKED: 503,
  FEATURE_STOPPED: 503,
  CONFLICT: 409,
  UPLOAD_FAILED: 502,
};

const badFile = (detail: string, status = 400) => NextResponse.json({ error: 'INVALID_FILE', detail }, { status });

/** Lee la petición, sea texto o archivo. Devuelve la respuesta de error si no es válida. */
async function readInput(request: NextRequest, shopId: string) {
  if (!request.headers.get('content-type')?.startsWith('multipart/form-data')) {
    return { body: await request.json().catch(() => null), attachment: undefined };
  }
  const tooBig = 'El archivo pesa más de 4 MB.';
  // Margen para el texto y los separadores del formulario.
  if (Number(request.headers.get('content-length') ?? 0) > MAX_ATTACHMENT_BYTES + 64 * 1024) return badFile(tooBig, 413);
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!form || !(file instanceof File)) return badFile('No llegó ningún archivo.');
  if (file.size > MAX_ATTACHMENT_BYTES) return badFile(tooBig, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = identifyFile(file.name, bytes);
  if (!type) return badFile('Este archivo no se puede enviar: su contenido no corresponde a un tipo admitido.');
  const filename = cleanFilename(file.name);
  const attachment: ReplyAttachment = {
    ...type, filename,
    voice: form.get('voice') === '1' && type.mime === 'audio/ogg',
    upload: () => uploadMedia(shopId, { bytes, mime: type.mime, filename }),
  };
  // WhatsApp no admite texto junto a un audio.
  return { body: { body: type.kind === 'audio' ? '' : form.get('body') ?? '', clientMessageId: form.get('clientMessageId') }, attachment };
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id } = await params;

    const access = await canAccessConversation(
      prisma, user, id,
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

    const input = await readInput(request, access.shopId);
    if (input instanceof NextResponse) return input;
    const { body, attachment } = input;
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
        attachment,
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

    if (result.outboxId) await deliverReply(access.shopId, result.outboxId);

    return NextResponse.json(result);
  }, request);
}
