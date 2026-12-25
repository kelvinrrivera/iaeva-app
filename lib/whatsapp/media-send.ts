/**
 * Envío de archivos y notas de voz por WhatsApp (solo con el número propio en Meta).
 *
 * Son dos pasos: se sube el archivo a WhatsApp, que devuelve un identificador, y después se
 * envía el mensaje que lo lleva. No guardamos copia: WhatsApp conserva lo subido 30 días.
 */
import { db } from '@/lib/database';
import { decryptShopSecrets } from '@/lib/security/shop-secrets';
import { fictionalSend } from '@/lib/whatsapp/fictional';
import { GRAPH_BASE } from '@/lib/whatsapp/meta-graph';
import type { OutboundKind } from '@/lib/inbox/attachment';

export class MediaSendError extends Error {}

async function credentials(shopId: string): Promise<{ token: string; phoneId: string }> {
  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { id: true, whatsappProvider: true, metaAccessToken: true, metaPhoneNumberId: true },
  });
  const token = shop?.whatsappProvider === 'META' ? decryptShopSecrets(shop).metaAccessToken : null;
  if (!token || !shop?.metaPhoneNumberId) {
    throw new MediaSendError('Para enviar audios y archivos, la clínica tiene que conectar su número de WhatsApp.');
  }
  return { token, phoneId: shop.metaPhoneNumberId };
}

export async function uploadMedia(shopId: string, file: { bytes: Uint8Array; mime: string; filename: string }): Promise<string> {
  const { token, phoneId } = await credentials(shopId);
  // Meta exige el códec en el tipo: `audio/ogg` a secas lo rechaza.
  const type = file.mime === 'audio/ogg' ? 'audio/ogg; codecs=opus' : file.mime;
  const form = new FormData();
  form.set('messaging_product', 'whatsapp');
  form.set('type', type);
  form.set('file', new Blob([new Uint8Array(file.bytes)], { type }), file.filename);
  let res: Response;
  try {
    res = await fetch(`${GRAPH_BASE}/${phoneId}/media`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form, signal: AbortSignal.timeout(40_000),
    });
  } catch {
    throw new MediaSendError('No se pudo subir el archivo a WhatsApp. Inténtalo otra vez.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.id) {
    // Sin el cuerpo del error: puede llevar identificadores de la cuenta.
    console.error('[media-send] Meta no aceptó el archivo', { shopId, status: res.status, code: data?.error?.code });
    throw new MediaSendError('WhatsApp no aceptó el archivo. Comprueba que se abre bien y prueba otra vez.');
  }
  return String(data.id);
}

export interface OutboundMedia {
  mediaId: string;
  kind: OutboundKind;
  filename?: string | null;
  caption?: string | null;
  /** Nota de voz (con micrófono y onda), no un archivo de audio. */
  voice?: boolean;
}

export async function sendWhatsAppMedia(
  shopId: string, to: string, media: OutboundMedia,
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const demo = fictionalSend(to, { kind: media.kind });
  if (demo) return demo;

  const { token, phoneId } = await credentials(shopId);
  const caption = media.caption ? { caption: media.caption } : {};
  const post = async (voice: boolean) => {
    const content = media.kind === 'audio' ? { id: media.mediaId, ...(voice ? { voice: true } : {}) }
      : media.kind === 'document' ? { id: media.mediaId, filename: media.filename ?? 'documento', ...caption }
      : { id: media.mediaId, ...caption };
    const res = await fetch(`${GRAPH_BASE}/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual',
        to: to.replace(/\D/g, ''), type: media.kind, [media.kind]: content,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    return { res, data: await res.json().catch(() => ({})) };
  };

  let { res, data } = await post(!!media.voice);
  // Rechazado por un parámetro: se repite como audio normal, que también se escucha.
  if (!res.ok && media.voice && data?.error?.code === 100) ({ res, data } = await post(false));
  if (!res.ok) {
    console.error('[media-send] Meta rechazó el envío', { shopId, status: res.status, code: data?.error?.code });
    return { success: false, error: data?.error?.message || 'WhatsApp rechazó el envío' };
  }
  return { success: true, messageId: data.messages?.[0]?.id };
}
