/**
 * Teléfonos de pacientes y de la clínica, según el país de la clínica.
 *
 * ## Formato que se guarda
 *
 * Dígitos con prefijo de país y sin «+»: el mismo identificador (`wa_id`) con el que llega
 * un mensaje de WhatsApp. Así un paciente dado de alta a mano y el mismo paciente cuando
 * escribe por WhatsApp son una sola ficha.
 *
 * Antes se guardaba lo que se tecleaba («809-555-0100»): no coincidía con el `wa_id`
 * («18095550100»), duplicaba pacientes y los recordatorios salían sin prefijo de país.
 *
 * ## Dos países donde WhatsApp no usa el formato oficial
 *
 * - **México:** el `wa_id` de un móvil lleva un «1» tras el 52 (`521` + 10 dígitos), aunque
 *   el plan de numeración lo eliminó en 2019.
 * - **Argentina:** los móviles van con «9» tras el 54 (`549` + 10 dígitos). Casi nadie lo
 *   escribe; sin él el número parece un fijo y WhatsApp no lo encuentra.
 */
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';

/** Número de ejemplo por país, para los campos de teléfono. */
export const PHONE_EXAMPLE: Record<string, string> = {
  DO: '809 555 0100',
  ES: '612 345 678',
  MX: '55 1234 5678',
  AR: '11 2345 6789',
  CL: '9 8765 4321',
  CO: '300 123 4567',
  GT: '5123 4567',
  HN: '9123 4567',
  SV: '7012 3456',
  CR: '8312 3456',
  PA: '6123 4567',
  EC: '099 123 4567',
  PE: '912 345 678',
  PY: '0961 456789',
  UY: '094 231 234',
};

export function phoneExample(country: string | null | undefined): string {
  return PHONE_EXAMPLE[(country ?? 'DO').toUpperCase()] ?? PHONE_EXAMPLE.DO;
}

/**
 * Normaliza un teléfono al formato de WhatsApp (dígitos con prefijo, sin «+»).
 *
 * `country` es el país de la clínica: se usa cuando el número se escribe sin prefijo.
 * Un número con «+» o con su prefijo internacional se respeta: un paciente de otro país
 * conserva el suyo. Devuelve `null` si no es un teléfono válido.
 */
export function normalizePhone(raw: string | null | undefined, country: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const cc = ((country ?? 'DO').toUpperCase()) as CountryCode;

  let digits = trimmed.replace(/\D/g, '');
  // «00» internacional → «+»
  const hasPlus = trimmed.startsWith('+') || trimmed.startsWith('00');
  if (trimmed.startsWith('00')) digits = digits.slice(2);

  // México con el «1» de WhatsApp (521 + 10 dígitos): la librería lo da por inválido.
  if (/^521\d{10}$/.test(digits) && (hasPlus || cc === 'MX' || digits.length === 13)) {
    return digits;
  }

  const parsed = parsePhoneNumberFromString(hasPlus ? `+${digits}` : trimmed, cc);
  if (!parsed || !parsed.isValid()) {
    // Ya viene como wa_id completo sin «+» (p. ej. «18095550100», «34612345678»).
    const asIntl = parsePhoneNumberFromString(`+${digits}`);
    if (asIntl && asIntl.isValid()) return toWhatsApp(asIntl.number.slice(1), asIntl.country);
    return null;
  }
  return toWhatsApp(parsed.number.slice(1), parsed.country);
}

/**
 * Teléfono para iniciar sesión por SMS (miembros del equipo): E.164 sin «+».
 *
 * Igual que `normalizePhone` salvo en México, donde el SMS va al número oficial
 * (52 + 10 dígitos), sin el «1» que solo usa WhatsApp. En Argentina se conserva el 9
 * de móvil, que el SMS internacional también necesita.
 */
export function normalizeLoginPhone(raw: string | null | undefined, country: string | null | undefined): string | null {
  const wa = normalizePhone(raw, country);
  if (!wa) return null;
  return /^521\d{10}$/.test(wa) ? `52${wa.slice(3)}` : wa;
}

function toWhatsApp(e164Digits: string, country: string | undefined): string {
  if (country === 'MX' && /^52\d{10}$/.test(e164Digits)) return `521${e164Digits.slice(2)}`;
  if (country === 'AR' && /^54\d{10}$/.test(e164Digits)) return `549${e164Digits.slice(2)}`;
  return e164Digits;
}

/**
 * Variantes con las que puede estar guardado el mismo número: la normalizada, la E.164
 * oficial y el formato sin normalizar de fichas antiguas. Para buscar antes de crear.
 */
export function phoneLookupVariants(normalized: string, raw?: string | null): string[] {
  const v = new Set<string>([normalized, `+${normalized}`]);
  if (/^521\d{10}$/.test(normalized)) v.add(`52${normalized.slice(3)}`);
  if (/^549\d{10}$/.test(normalized)) v.add(`54${normalized.slice(3)}`);
  if (/^1\d{10}$/.test(normalized)) {
    // Fichas antiguas de RD guardadas como se tecleaban.
    const local = normalized.slice(1);
    v.add(local);
    v.add(`${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}`);
  }
  if (raw) v.add(raw.trim());
  return [...v];
}

/** País del número por su prefijo («+1 809…» → DO), o `null`. `fallback` es el de un número sin prefijo. */
export function phoneCountry(raw: string | null | undefined, fallback: string | null | undefined): string | null {
  const wa = normalizePhone(raw, fallback);
  if (!wa) return null;
  if (/^521\d{10}$/.test(wa)) return 'MX';
  return parsePhoneNumberFromString(`+${wa}`)?.country ?? null;
}

/** Para mostrar: «+34 612 34 56 78». Si no se reconoce, se devuelve tal cual. */
export function formatPhoneDisplay(stored: string | null | undefined): string {
  if (!stored) return '';
  const digits = stored.replace(/\D/g, '');
  const mx = /^521(\d{10})$/.exec(digits);
  const parsed = parsePhoneNumberFromString(`+${mx ? `52${mx[1]}` : digits}`);
  return parsed?.isValid() ? parsed.formatInternational() : stored;
}
