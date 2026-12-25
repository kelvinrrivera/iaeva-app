/**
 * Nota de voz del navegador (WebM/Opus) → Ogg/Opus.
 *
 * Chrome y Edge graban en WebM, que WhatsApp no admite. El audio ya es Opus, que es lo que
 * WhatsApp pide: basta con cambiar el envoltorio, sin recodificar ni instalar ffmpeg.
 * Devuelve `null` si no es un WebM con una pista Opus.
 */

const ID = { segment: 0x18538067, cluster: 0x1f43b675, tracks: 0x1654ae6b, entry: 0xae, codec: 0x86, priv: 0x63a2, group: 0xa0, block: 0xa1, simple: 0xa3 };
const CONTAINERS = new Set([ID.segment, ID.cluster, ID.tracks, ID.entry, ID.group]);

/** Entero EBML de longitud variable. `null` como valor = «tamaño desconocido» (grabación en vivo). */
function vint(b: Uint8Array, at: number, keepMarker: boolean): { value: number | null; size: number } | null {
  const first = b[at];
  if (!first) return null;
  const size = Math.clz32(first) - 23;
  if (at + size > b.length) return null;
  let value = keepMarker ? first : first & (0xff >> size);
  let ones = (first | (0xff << (8 - size)) & 0xff) === 0xff;
  for (let i = 1; i < size; i++) {
    value = value * 256 + b[at + i];
    ones = ones && b[at + i] === 0xff;
  }
  return { value: !keepMarker && ones ? null : value, size };
}

function readWebm(b: Uint8Array): { head: Uint8Array; packets: Uint8Array[] } | null {
  if (b[0] !== 0x1a || b[1] !== 0x45 || b[2] !== 0xdf || b[3] !== 0xa3) return null;
  let head: Uint8Array | null = null;
  let opus = false;
  const packets: Uint8Array[] = [];
  let at = 0;
  while (at < b.length) {
    const id = vint(b, at, true);
    if (!id) break;
    const len = vint(b, at + id.size, false);
    if (!len) break;
    const start = at + id.size + len.size;
    // Los contenedores se recorren por dentro; el recorrido es plano, así que da igual que
    // no digan cuánto miden.
    if (CONTAINERS.has(id.value!)) { at = start; continue; }
    if (len.value === null) return null;
    const data = b.subarray(start, start + len.value);
    if (data.length < len.value) break; // último bloque cortado
    if (id.value === ID.codec) opus = new TextDecoder().decode(data).startsWith('A_OPUS');
    else if (id.value === ID.priv) head = data;
    else if (id.value === ID.simple || id.value === ID.block) {
      const track = vint(data, 0, false);
      if (!track) return null;
      const flags = data[track.size + 2];
      if (flags & 0x06) return null; // varios paquetes por bloque: el navegador no lo usa
      packets.push(data.subarray(track.size + 3));
    }
    at = start + len.value;
  }
  if (!opus || !head || head.length < 19 || packets.length === 0) return null;
  return { head, packets };
}

/** Duración de un paquete Opus en muestras a 48 kHz (RFC 6716, 3.1). */
function packetSamples(p: Uint8Array): number {
  if (p.length === 0) return 0;
  const config = p[0] >> 3;
  const frame = config < 12 ? [480, 960, 1920, 2880][config & 3] : config < 16 ? [480, 960][config & 1] : [120, 240, 480, 960][config & 3];
  const code = p[0] & 3;
  return frame * (code === 0 ? 1 : code === 3 ? (p[1] ?? 0) & 0x3f : 2);
}

const CRC = Array.from({ length: 256 }, (_, i) => {
  let r = i << 24;
  for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
  return r >>> 0;
});

function page(packets: Uint8Array[], type: number, granule: number, seq: number): Uint8Array {
  const lacing = packets.flatMap((p) => [...Array(Math.floor(p.length / 255)).fill(255), p.length % 255]);
  const size = packets.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(27 + lacing.length + size);
  const v = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53, 0, type]);
  v.setBigInt64(6, BigInt(granule), true);
  v.setUint32(14, 1, true); // número de serie: un solo flujo
  v.setUint32(18, seq, true);
  out[26] = lacing.length;
  out.set(lacing, 27);
  let at = 27 + lacing.length;
  for (const p of packets) { out.set(p, at); at += p.length; }
  let crc = 0;
  for (const byte of out) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  v.setUint32(22, crc, true);
  return out;
}

export function webmToOgg(webm: Uint8Array): Uint8Array | null {
  const src = readWebm(webm);
  if (!src) return null;
  const vendor = new TextEncoder().encode('iaeva');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(new TextEncoder().encode('OpusTags'));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);

  const pages = [page([src.head], 2, 0, 0), page([tags], 0, 0, 1)];
  let granule = 0;
  let batch: Uint8Array[] = [];
  let segments = 0;
  const flush = (last: boolean) => { pages.push(page(batch, last ? 4 : 0, granule, pages.length)); batch = []; segments = 0; };
  for (const p of src.packets) {
    const need = Math.floor(p.length / 255) + 1;
    if (need > 255) return null;
    // Páginas de hasta 1 s: así se puede avanzar y retroceder en la nota.
    if (batch.length >= 50 || segments + need > 255) flush(false);
    batch.push(p);
    segments += need;
    granule += packetSamples(p);
  }
  flush(true);
  const out = new Uint8Array(pages.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pages) { out.set(p, at); at += p.length; }
  return out;
}
