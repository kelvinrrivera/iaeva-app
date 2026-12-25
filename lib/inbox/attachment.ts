/**
 * Archivos que el equipo puede enviar desde la bandeja. Lo comparten navegador y servidor.
 *
 * El tamaño lo limita el servidor donde corre la aplicación (4,5 MB por petición), no
 * WhatsApp. Las fotos se reducen antes de subirlas. Subir más obligaría a guardar los
 * archivos en un almacén propio, y serían datos de salud sin plazo de borrado decidido.
 */
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

export type OutboundKind = 'image' | 'document' | 'audio';
interface FileType { mime: string; kind: OutboundKind; magic: number[][] | null }

const ZIP = [[0x50, 0x4b, 0x03, 0x04]];
const OLE = [[0xd0, 0xcf, 0x11, 0xe0]];
const OFFICE = 'application/vnd.openxmlformats-officedocument';
const TYPES: Record<string, FileType> = {
  jpg: { mime: 'image/jpeg', kind: 'image', magic: [[0xff, 0xd8, 0xff]] },
  jpeg: { mime: 'image/jpeg', kind: 'image', magic: [[0xff, 0xd8, 0xff]] },
  png: { mime: 'image/png', kind: 'image', magic: [[0x89, 0x50, 0x4e, 0x47]] },
  pdf: { mime: 'application/pdf', kind: 'document', magic: [[0x25, 0x50, 0x44, 0x46]] },
  docx: { mime: `${OFFICE}.wordprocessingml.document`, kind: 'document', magic: ZIP },
  xlsx: { mime: `${OFFICE}.spreadsheetml.sheet`, kind: 'document', magic: ZIP },
  pptx: { mime: `${OFFICE}.presentationml.presentation`, kind: 'document', magic: ZIP },
  doc: { mime: 'application/msword', kind: 'document', magic: OLE },
  xls: { mime: 'application/vnd.ms-excel', kind: 'document', magic: OLE },
  ppt: { mime: 'application/vnd.ms-powerpoint', kind: 'document', magic: OLE },
  txt: { mime: 'text/plain', kind: 'document', magic: null },
  mp3: { mime: 'audio/mpeg', kind: 'audio', magic: [[0x49, 0x44, 0x33], [0xff, 0xfb], [0xff, 0xf3], [0xff, 0xf2]] },
  // MP4: los cuatro primeros bytes son un tamaño; la firma «ftyp» va detrás.
  m4a: { mime: 'audio/mp4', kind: 'audio', magic: [[-1, -1, -1, -1, 0x66, 0x74, 0x79, 0x70]] },
  ogg: { mime: 'audio/ogg', kind: 'audio', magic: [[0x4f, 0x67, 0x67, 0x53]] },
};

export const ACCEPTED_FILES = Object.keys(TYPES).map((e) => `.${e}`).join(',');

/** Extensión con la que se descarga un archivo de ese tipo («.pdf»), o vacío. */
export const extensionFor = (mime: string | null | undefined): string => {
  const ext = Object.keys(TYPES).find((e) => TYPES[e].mime === mime);
  return ext ? `.${ext}` : '';
};

const extensionOf = (name: string): string => /\.([a-z0-9]+)$/i.exec(name.trim())?.[1].toLowerCase() ?? '';
export const isAcceptedName = (name: string): boolean => extensionOf(name) in TYPES;

/**
 * Tipo real del archivo: por la extensión, y con los primeros bytes de acuerdo. Meta rechaza
 * un archivo cuyo contenido no es lo que dice, y lo hace después de haberlo aceptado.
 */
export function identifyFile(name: string, bytes: Uint8Array): { mime: string; kind: OutboundKind } | null {
  const type = Object.hasOwn(TYPES, extensionOf(name)) ? TYPES[extensionOf(name)] : null;
  if (!type || bytes.length === 0) return null;
  const ok = type.magic
    ? type.magic.some((m) => m.every((v, i) => v === -1 || bytes[i] === v))
    : !bytes.subarray(0, 4096).includes(0);
  return ok ? { mime: type.mime, kind: type.kind } : null;
}

/** Nombre que verá el paciente: sin rutas ni caracteres de control. */
export function cleanFilename(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  const ext = extensionOf(base);
  const stem = ext ? base.slice(0, -(ext.length + 1)) : base;
  return `${stem.slice(0, 100) || 'documento'}${ext ? `.${ext}` : ''}`;
}
