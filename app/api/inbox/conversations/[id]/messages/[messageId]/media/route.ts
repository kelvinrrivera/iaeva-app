/**
 * Adjunto de un mensaje de la bandeja.
 *
 *   GET /api/inbox/conversations/[id]/messages/[messageId]/media
 *
 * Lo pide a WhatsApp en el momento y lo entrega sin guardarlo. Los permisos son los de la
 * conversación, y el mensaje se busca **dentro** de ella y de la clínica: conocer su id no
 * basta.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { canAccessConversation } from '@/lib/inbox/permissions';
import { MediaUnavailableError, openMetaMedia } from '@/lib/whatsapp/meta-media';

export const maxDuration = 60;

const MAX_BYTES = 100 * 1024 * 1024;

/**
 * Tipos que el navegador puede mostrar dentro de la aplicación. El tipo lo declara quien
 * envía: un HTML o un SVG servido desde nuestro dominio ejecutaría código con la sesión de
 * recepción, así que todo lo demás se descarga.
 */
const INLINE = /^(image\/(jpeg|png|webp)|audio\/(ogg|mpeg|mp4|aac|amr)|video\/(mp4|3gpp))$/;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; messageId: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id, messageId } = await params;
    const access = await canAccessConversation(prisma, { id: user.id, shopId: user.shopId, role: user.role }, id);
    if (!access.allowed) {
      return NextResponse.json({ error: access.code }, { status: access.code === 'NOT_FOUND' ? 404 : 403 });
    }

    const message = await prisma.inboxMessage.findFirst({
      where: { id: messageId, shopId: access.shopId, conversationId: access.conversationId },
      select: { mediaRef: true, mediaType: true },
    });
    if (!message?.mediaRef) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });

    try {
      const file = await openMetaMedia(message.mediaRef, access.shopId, MAX_BYTES);
      const inline = INLINE.test(message.mediaType ?? '');
      const headers = new Headers({
        'Content-Type': inline ? message.mediaType! : 'application/octet-stream',
        'Content-Disposition': inline ? 'inline' : `attachment; filename="documento${message.mediaType === 'application/pdf' ? '.pdf' : ''}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      const length = file.headers.get('content-length');
      if (length && !file.headers.get('content-encoding')) headers.set('Content-Length', length);
      return new NextResponse(file.body, { headers });
    } catch (e: any) {
      console.error('[inbox/media] No se pudo entregar el adjunto:', e?.message);
      const gone = e instanceof MediaUnavailableError;
      return NextResponse.json({ error: gone ? 'MEDIA_GONE' : 'MEDIA_ERROR' }, { status: gone ? 410 : 502 });
    }
  }, request);
}
