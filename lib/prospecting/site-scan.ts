/**
 * Lectura de la web pública de una clínica: emails publicados, enlace de WhatsApp y si ya
 * tiene reserva online. Puro: recibe HTML. La descarga vive en `fetch-site.ts`.
 */

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const FILE_EXT = /\.(png|jpe?g|gif|svg|webp|js|css|ico)$/i;

export function scanSite(html: string, _baseUrl: string): {
  emails: string[];
  hasWhatsappLink: boolean;
  hasOnlineBooking: boolean;
} {
  const found = new Set<string>();
  for (const m of html.matchAll(/mailto:([^"'?\s>]+)/gi)) found.add(decodeSafe(m[1]).toLowerCase());
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ');
  for (const m of text.matchAll(EMAIL)) found.add(m[0].toLowerCase());
  const emails = [...found].filter((e) => /^[^@]+@[^@]+\.[a-z]{2,}$/.test(e) && !FILE_EXT.test(e));

  const hasWhatsappLink = /(wa\.me\/|api\.whatsapp\.com\/send|web\.whatsapp\.com\/send|whatsapp:\/\/send)/i.test(html);
  const hasOnlineBooking =
    /(doctoralia\.|calendly\.com|agendapro\.|simplybook\.|setmore\.com|reservo\.cl|docplanner\.|calendar\.app\.google|appointments?\.google)/i.test(html) ||
    /(reserva(r)? (tu |una )?cita online|agenda(r)? (tu |una )?cita online|reserva online|agendar online|pedir cita online)/i.test(text);

  return { emails, hasWhatsappLink, hasOnlineBooking };
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Directorios y redes: no son la web de la clínica y no se rastrean. */
const DIRECTORIES = [
  'doctoralia.', 'docplanner.', 'facebook.com', 'instagram.com', 'linktr.ee', 'wa.me', 'whatsapp.com',
  'google.com', 'goo.gl', 'tiktok.com', 'youtube.com', 'topdoctors.', 'doctoranytime.', 'booksy.com',
];

export function isDirectoryDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  return DIRECTORIES.some((x) => d.includes(x));
}

export function webDomainOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Temas de reseñas que delatan que no se contesta o se espera demasiado. */
const PAIN_TOPICS = ['no contestan', 'no responden', 'teléfono', 'telefono', 'espera', 'whatsapp', 'cita', 'nunca contestan'];

export function painSignalsFromTopics(topics: Record<string, number> | null | undefined): number {
  if (!topics) return 0;
  const hits = Object.keys(topics).filter((t) => PAIN_TOPICS.some((p) => t.toLowerCase().includes(p))).length;
  return Math.min(3, hits);
}
