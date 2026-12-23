/**
 * Resuelve la clínica destinataria de un evento del webhook de Meta.
 *
 * Solo usa datos que fija el servidor al conectar WhatsApp, nunca campos que la clínica
 * edita en su ficha: con un campo editable, una clínica podía quedarse con los mensajes de
 * los pacientes de otra (revisión de seguridad 2026-12-22, A1).
 *
 * 1. `phone_number_id` contra `metaPhoneNumberId`: estable y único por número.
 * 2. Respaldo para clínicas antiguas sin `metaPhoneNumberId`: el número visible contra
 *    `whatsappPhoneNumber`, en sus formatos habituales, y solo si coincide exactamente una.
 *    Con dos coincidencias no se elige: mejor no responder que responder desde otra clínica.
 */

export interface ShopLookupDb {
  shop: {
    findFirst(args: { where: Record<string, unknown>; select: { id: true } }): Promise<{ id: string } | null>;
    findMany(args: { where: Record<string, unknown>; select: { id: true }; take: number }): Promise<{ id: string }[]>;
  };
}

export async function resolveShopForMetaEvent(
  db: ShopLookupDb,
  phoneNumberId: string | undefined,
  businessNumber: string | undefined,
): Promise<{ id: string } | null> {
  if (phoneNumberId) {
    const byId = await db.shop.findFirst({ where: { metaPhoneNumberId: phoneNumberId }, select: { id: true } });
    if (byId) return byId;
  }

  const digits = businessNumber?.replace(/\D/g, '');
  if (!digits) return null;

  const candidates = await db.shop.findMany({
    where: {
      metaPhoneNumberId: null,
      whatsappPhoneNumber: { in: [...new Set([businessNumber!, digits, `+${digits}`])] },
    },
    select: { id: true },
    take: 2,
  });
  return candidates.length === 1 ? candidates[0] : null;
}

/**
 * Igual criterio para el webhook de Twilio: el número que llega (sin `whatsapp:` ni `+`)
 * contra `whatsappPhoneNumber` de clínicas con proveedor Twilio, en sus formatos habituales,
 * y solo si coincide exactamente una. Antes era `findFirst`: con dos clínicas guardando el
 * mismo número en formatos distintos, elegía una cualquiera.
 */
export async function resolveShopForTwilio(
  db: ShopLookupDb,
  businessNumber: string,
): Promise<{ id: string } | null> {
  const digits = businessNumber.replace(/\D/g, '');
  if (!digits) return null;
  const candidates = await db.shop.findMany({
    where: {
      whatsappProvider: 'TWILIO',
      whatsappPhoneNumber: { in: [...new Set([businessNumber, digits, `+${digits}`, `+1${digits}`])] },
    },
    select: { id: true },
    take: 2,
  });
  return candidates.length === 1 ? candidates[0] : null;
}
