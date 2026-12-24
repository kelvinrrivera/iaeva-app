/**
 * Mensajes de WhatsApp que no son texto.
 *
 * El asistente **no mira** las imágenes, a propósito: una foto enviada a una clínica casi
 * siempre es clínica (una herida, una radiografía, un diente roto) y comentarla sería valorar
 * un síntoma. Se guarda en la bandeja para que la vea una persona, y al paciente se le dice
 * exactamente eso.
 */

export type AttachmentKind = 'image' | 'video' | 'document' | 'audio' | 'sticker' | 'other';

export interface InboundAttachment {
  kind: AttachmentKind;
  /** Identificador de Meta. Nunca una URL. */
  mediaId: string | null;
  mimeType: string | null;
  /** Texto que el paciente escribió junto al adjunto. */
  caption: string | null;
  /** Qué mostrar en la bandeja cuando no hay ni texto ni fichero que abrir. */
  placeholder: string | null;
}

const MEDIA_ID = /^\d{1,64}$/;
const MIME = /^[a-z]+\/[a-z0-9.+-]{1,100}$/;

const baseMime = (raw: unknown): string | null => {
  const v = typeof raw === 'string' ? raw.split(';')[0].trim().toLowerCase() : '';
  return MIME.test(v) ? v : null;
};

/** `null` si el mensaje no es un adjunto (texto, botón) o no pide nada (una reacción). */
export function readAttachment(message: any): InboundAttachment | null {
  const type = message?.type;
  switch (type) {
    case 'image':
    case 'video':
    case 'document':
    case 'audio':
    case 'sticker': {
      const m = message[type] ?? {};
      const id = String(m.id ?? '');
      const mediaId = MEDIA_ID.test(id) ? id : null;
      const caption = typeof m.caption === 'string' && m.caption.trim() ? m.caption.trim() : null;
      return { kind: type, mediaId, mimeType: baseMime(m.mime_type), caption, placeholder: mediaId ? null : 'Adjunto que no se pudo recuperar' };
    }
    case 'location':
      return { kind: 'other', mediaId: null, mimeType: null, caption: null, placeholder: 'Compartió una ubicación' };
    case 'contacts':
      return { kind: 'other', mediaId: null, mimeType: null, caption: null, placeholder: 'Compartió un contacto' };
    case 'unsupported':
      return { kind: 'other', mediaId: null, mimeType: null, caption: null, placeholder: 'Mensaje que WhatsApp no deja abrir aquí. Míralo en el móvil de la clínica.' };
    default:
      return null;
  }
}

const RECEIVED: Record<Exclude<AttachmentKind, 'sticker'>, string> = {
  image: 'He recibido tu foto. Soy el asistente con IA y no puedo ver imágenes, así que la he dejado en la bandeja del equipo para que la vea una persona.',
  video: 'He recibido tu vídeo. Soy el asistente con IA y no puedo ver vídeos, así que lo he dejado en la bandeja del equipo para que lo vea una persona.',
  document: 'He recibido tu documento. Soy el asistente con IA y no puedo ver documentos, así que lo he dejado en la bandeja del equipo para que lo vea una persona.',
  audio: 'He recibido tu nota de voz, pero no he conseguido entenderla. Soy el asistente con IA: ¿me lo escribes? También la he dejado en la bandeja del equipo.',
  other: 'He recibido tu mensaje. Soy el asistente con IA y no puedo ver ese tipo de contenido, así que lo he dejado en la bandeja del equipo.',
};

/** Respuesta fija. `null` si no hace falta contestar (un sticker). */
export function attachmentReply(kind: AttachmentKind): string | null {
  if (kind === 'sticker') return null;
  return `${RECEIVED[kind]}\n\nSi quieres pedir, cambiar o cancelar una cita, escríbemelo por aquí. Si es una urgencia, llama a la clínica o a emergencias.`;
}

/** Lo que el asistente sabe de un adjunto que venía con texto. */
export function attachmentNote(kind: AttachmentKind): string {
  const what = kind === 'video' ? 'un vídeo' : kind === 'document' ? 'un documento' : 'una foto';
  return `[El paciente adjuntó ${what}. Tú no puedes ver el adjunto; el equipo lo verá en la bandeja. Díselo y no comentes su contenido. El equipo ya está avisado: no hace falta escalate_to_human por el adjunto; sigue con lo que pida.]`;
}

/** Quien manda una foto tiene que saber quién la verá, lo escriba o no el modelo. */
export function withAttachmentNotice(reply: string, kind: AttachmentKind): string {
  if (/\b(foto|imagen|v[ií]deo|documento|archivo|adjunt\w*)\b/i.test(reply)) return reply;
  const what = kind === 'video' ? 'El vídeo lo' : kind === 'document' ? 'El documento lo' : 'La foto la';
  return `${reply}\n\n${what} verá el equipo: el asistente no puede abrir archivos.`;
}

/** Nombre corto para la lista de conversaciones. */
export function attachmentLabel(mimeType: string | null | undefined): string {
  const t = mimeType ?? '';
  if (t === 'image/webp') return 'Sticker o imagen';
  if (t.startsWith('image/')) return 'Foto';
  if (t.startsWith('video/')) return 'Vídeo';
  if (t.startsWith('audio/')) return 'Nota de voz';
  return 'Documento';
}
