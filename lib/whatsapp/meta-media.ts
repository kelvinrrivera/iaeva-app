/**
 * Descarga de adjuntos de WhatsApp (Meta), con las credenciales de la clínica.
 *
 * El adjunto **no se guarda**: se pide a Meta cuando alguien del equipo lo abre. WhatsApp lo
 * conserva solo unos días; pasado ese plazo la bandeja lo dice. Copiarlo a un almacén propio
 * crearía un archivo de fotos clínicas sin plazo de borrado decidido.
 */

import { db } from '@/lib/database';
import { decryptShopSecrets } from '@/lib/security/shop-secrets';
import { GRAPH_BASE } from '@/lib/whatsapp/meta-graph';

/** Únicos hosts de los que se descarga (evita que una respuesta manipulada apunte a otro sitio). */
const META_MEDIA_HOSTS = ['lookaside.fbsbx.com', 'scontent.whatsapp.net'];

export class MediaUnavailableError extends Error {}

function isMetaMediaUrl(raw: unknown): raw is string {
  try {
    const u = new URL(String(raw));
    return u.protocol === 'https:' && META_MEDIA_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

/**
 * Token para leer un adjunto. El de la clínica primero: con la conexión propia de cada
 * clínica, el adjunto pertenece a su cuenta y el token global no puede leerlo.
 */
async function mediaToken(shopId: string): Promise<string> {
  const row = await db.shop.findUnique({ where: { id: shopId }, select: { id: true, metaAccessToken: true } });
  const token = (row ? decryptShopSecrets(row).metaAccessToken : null) || process.env.WHATSAPP_ACCESS_TOKEN;
  if (!token) throw new Error('Sin credenciales de WhatsApp para descargar el adjunto');
  return token;
}

/** Abre la descarga. Quien llama consume el cuerpo y aplica su propio límite. */
export async function openMetaMedia(mediaId: string, shopId: string, maxBytes: number): Promise<Response> {
  if (!/^\d{1,64}$/.test(mediaId)) throw new MediaUnavailableError('Identificador de adjunto no válido');
  const headers = { Authorization: `Bearer ${await mediaToken(shopId)}` };

  const lookup = await fetch(`${GRAPH_BASE}/${mediaId}`, { headers, signal: AbortSignal.timeout(15_000) });
  // Solo el código: el cuerpo del error de Meta puede llevar identificadores de la cuenta.
  if (!lookup.ok) throw new MediaUnavailableError(`Meta no entregó el adjunto (${lookup.status})`);
  const info = await lookup.json();
  if (!isMetaMediaUrl(info?.url)) throw new Error('Meta devolvió una dirección de adjunto no esperada');
  if (Number(info.file_size ?? 0) > maxBytes) throw new MediaUnavailableError('Adjunto demasiado grande');

  const file = await fetch(info.url, { headers, redirect: 'error', signal: AbortSignal.timeout(45_000) });
  if (!file.ok || !file.body) throw new MediaUnavailableError(`Descarga fallida (${file.status})`);
  if (Number(file.headers.get('content-length') ?? 0) > maxBytes) throw new MediaUnavailableError('Adjunto demasiado grande');
  return file;
}
