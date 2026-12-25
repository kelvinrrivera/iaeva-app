/**
 * Acceso a los secretos de proveedor de una clínica (DEF-007).
 *
 * Punto único por el que pasan los tokens al leerse y al guardarse. Existe separado de
 * `lib/security/secret-box.ts` —que solo sabe de criptografía— y de
 * `lib/whatsapp/credentials.ts` —que decide qué credencial usar y sigue siendo pura—
 * porque cada uno responde a una pregunta distinta: cómo se cifra, qué se cifra, y cuál se
 * elige.
 *
 * ## Por qué importa que sea un solo sitio
 *
 * Si cada ruta descifrara por su cuenta, bastaría con que una olvidara hacerlo para que un
 * token cifrado se enviara a Meta tal cual —fallo visible, se arregla— o, peor, para que
 * una escritura guardara texto plano y nadie lo notara durante meses. Con una sola puerta,
 * el backfill puede afirmar algo comprobable sobre el estado de la tabla.
 *
 * ## Campos cubiertos
 *
 * Los cuatro secretos de proveedor por clínica que estaban en claro. `icsToken` va aparte:
 * se compara contra lo que llega en una URL, así que necesita ser buscable por igualdad y
 * se trata en su propio flujo.
 */

import type { PrismaClient } from '@prisma/client';
import {
  encryptSecret,
  decryptIfNeeded,
  isEncrypted,
  type SecretContext,
} from './secret-box';

/** Campos de `Shop` que se guardan cifrados. */
export const ENCRYPTED_SHOP_FIELDS = [
  'metaAccessToken',
  'twilioAuthToken',
  'googleCalendarRefreshToken',
] as const;

export type EncryptedShopField = (typeof ENCRYPTED_SHOP_FIELDS)[number];

/**
 * Campos de `Shop` que nunca salen en una respuesta de la API (seguridad 2026-12-22, M2).
 *
 * Los tokens van cifrados, pero no hay motivo para enviarlos. `icsToken` sí está en claro y
 * es la llave del feed del calendario con las citas de todos los pacientes: solo lo
 * entrega `/api/calendar/settings`, a dueños y responsables.
 */
export const SHOP_RESPONSE_HIDDEN_FIELDS = [
  ...ENCRYPTED_SHOP_FIELDS,
  'twilioAccountSid',
  'googleOauthState',
  'googleOauthStateExpiresAt',
  'icsToken',
] as const;

/** Copia de la clínica sin los campos de `SHOP_RESPONSE_HIDDEN_FIELDS`. */
export function toShopResponse<T extends object>(shop: T): Omit<T, (typeof SHOP_RESPONSE_HIDDEN_FIELDS)[number]> {
  const out = { ...shop } as Record<string, unknown>;
  for (const f of SHOP_RESPONSE_HIDDEN_FIELDS) delete out[f];
  return out as Omit<T, (typeof SHOP_RESPONSE_HIDDEN_FIELDS)[number]>;
}

/**
 * Lo que necesitan de la clínica un profesional y recepción para trabajar: país, zona,
 * moneda, servicios y nombres del equipo. Ni configuración, ni plan, ni datos de cobro.
 */
export function toStaffShopResponse(shop: Record<string, unknown> & { professionals?: { id: string; name: string }[] }) {
  const { id, name, logoUrl, country, timezone, currency, locale, shopType, services, professionals } = shop;
  return {
    id, name, logoUrl, country, timezone, currency, locale, shopType, services,
    professionals: (professionals ?? []).map((p) => ({ id: p.id, name: p.name })),
  };
}

/**
 * Secretos heredados en claro encontrados al leer.
 *
 * Se registra el **campo y el tenant**, nunca el valor. Un contador a cero es la prueba de
 * que el backfill terminó; sin esto, «ya está todo cifrado» sería una suposición.
 */
const legacyPlaintextSeen = new Map<string, number>();

function noteLegacy(ctx: SecretContext): void {
  const key = `${ctx.shopId}:${ctx.field}`;
  legacyPlaintextSeen.set(key, (legacyPlaintextSeen.get(key) ?? 0) + 1);
}

/** Cuántos secretos en claro se han leído en este proceso. Para el panel de salud. */
export function legacyPlaintextCount(): number {
  return legacyPlaintextSeen.size;
}

export function resetLegacyPlaintextTracking(): void {
  legacyPlaintextSeen.clear();
}

export interface ShopSecretRow {
  id: string;
  metaAccessToken?: string | null;
  twilioAuthToken?: string | null;
  googleCalendarRefreshToken?: string | null;
}

/**
 * Descifra los secretos de una fila ya leída.
 *
 * Devuelve una copia: no muta la fila que venga de Prisma, para que nadie la reescriba por
 * accidente con los valores en claro dentro.
 */
export function decryptShopSecrets<T extends ShopSecretRow>(row: T): T {
  const out = { ...row };

  for (const field of ENCRYPTED_SHOP_FIELDS) {
    const value = row[field as keyof T] as string | null | undefined;
    if (value === null || value === undefined) continue;

    // Un fallo de integridad se propaga: convertirlo en `null` haría que el resto del
    // código lo leyera como «clínica sin configurar», que es un diagnóstico falso.
    (out as Record<string, unknown>)[field] = decryptIfNeeded(
      value,
      { shopId: row.id, field },
      noteLegacy,
    );
  }

  return out;
}

/**
 * Prepara los secretos para guardarlos.
 *
 * Solo toca los campos presentes en `data`: un `update` parcial no debe reescribir lo que
 * no menciona.
 */
export function encryptShopSecrets(
  shopId: string,
  data: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...data };

  for (const field of ENCRYPTED_SHOP_FIELDS) {
    if (!(field in out)) continue;

    const value = out[field];
    if (value === null || value === undefined || value === '') continue;
    if (typeof value !== 'string') continue;

    // Idempotente: volver a cifrar lo ya cifrado produciría una capa más que nadie sabría
    // deshacer.
    if (isEncrypted(value)) continue;

    out[field] = encryptSecret(value, { shopId, field });
  }

  return out;
}

/**
 * Lee una clínica con sus secretos ya descifrados.
 *
 * Conveniencia para el camino habitual, que es leer una fila y usar sus credenciales.
 */
export async function findShopWithSecrets(
  prisma: PrismaClient,
  shopId: string,
): Promise<ShopSecretRow & Record<string, unknown> | null> {
  const shop = await prisma.shop.findUnique({ where: { id: shopId } });
  if (!shop) return null;
  return decryptShopSecrets(shop as ShopSecretRow & Record<string, unknown>);
}

/** Guarda secretos de una clínica, cifrándolos. */
export async function updateShopSecrets(
  prisma: PrismaClient,
  shopId: string,
  data: Record<string, unknown>,
): Promise<void> {
  await prisma.shop.update({
    where: { id: shopId },
    data: encryptShopSecrets(shopId, data) as never,
  });
}
