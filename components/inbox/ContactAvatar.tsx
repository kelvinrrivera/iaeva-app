/**
 * Avatar de un contacto de la bandeja: iniciales sobre un color fijo por número.
 *
 * No hay foto: la API oficial de WhatsApp no da la foto de perfil de los usuarios, y
 * obtenerla por vías no oficiales pone en riesgo el número de la clínica. El color sale
 * del teléfono, así que el mismo contacto tiene siempre el mismo.
 */

import { formatPhoneDisplay } from '@/lib/phone';

const COLORS = [
  'bg-emerald-100 text-emerald-800',
  'bg-sky-100 text-sky-800',
  'bg-violet-100 text-violet-800',
  'bg-amber-100 text-amber-800',
  'bg-rose-100 text-rose-800',
  'bg-teal-100 text-teal-800',
  'bg-indigo-100 text-indigo-800',
  'bg-orange-100 text-orange-800',
];

export interface ContactNames {
  phoneNumber: string;
  clientName: string | null;
  whatsappName: string | null;
}

/** Lo que se muestra como nombre: la ficha, si no WhatsApp, si no el teléfono. */
export function contactLabel(c: ContactNames): string {
  return c.clientName ?? c.whatsappName ?? formatPhoneDisplay(c.phoneNumber);
}

function initials(name: string | null): string | null {
  if (!name) return null;
  const words = name
    .split(/\s+/)
    .map((w) => [...w].find((ch) => /\p{L}/u.test(ch)))
    .filter(Boolean) as string[];
  if (words.length === 0) return null;
  return (words[0] + (words.length > 1 ? words[words.length - 1] : '')).toUpperCase();
}

export default function ContactAvatar({ contact, size = 'md' }: { contact: ContactNames; size?: 'sm' | 'md' | 'lg' }) {
  let hash = 0;
  for (const ch of contact.phoneNumber) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const color = COLORS[hash % COLORS.length];
  const text = initials(contact.clientName ?? contact.whatsappName) ?? '#';
  const dim = size === 'sm' ? 'w-8 h-8 text-xs' : size === 'lg' ? 'w-12 h-12 text-base' : 'w-10 h-10 text-sm';
  return (
    <span
      aria-hidden="true"
      className={`${dim} ${color} shrink-0 rounded-full inline-flex items-center justify-center font-semibold select-none`}
    >
      {text}
    </span>
  );
}
