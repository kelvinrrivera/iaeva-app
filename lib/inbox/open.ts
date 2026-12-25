/**
 * Abre la conversación de un paciente por su teléfono: la que ya existe o una nueva.
 *
 * Crear la fila no envía nada. Solo se crea para alguien que ya es paciente de la clínica
 * o tiene cita en ella: la dirección lleva el teléfono, y un enlace manipulado no debe
 * poder llenar la bandeja de números ajenos.
 */
import type { PrismaClient } from '@prisma/client';
import { canSeeConversation, type ScopedUser } from '@/lib/auth/scope';
import { normalizePhone, phoneLookupVariants } from '@/lib/phone';

export type OpenResult =
  | { ok: true; id: string }
  | { ok: false; code: 'INVALID_PHONE' | 'NOT_FOUND'; detail: string };

const NOT_FOUND: OpenResult = {
  ok: false, code: 'NOT_FOUND', detail: 'Ese número no es de un paciente que puedas ver en esta clínica.',
};

export async function openConversation(
  prisma: PrismaClient,
  user: ScopedUser & { shopId: string },
  phone: string,
): Promise<OpenResult> {
  const { shopId } = user;
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { country: true } });
  const wa = normalizePhone(phone, shop?.country);
  if (!wa) {
    return { ok: false, code: 'INVALID_PHONE', detail: 'El teléfono de este paciente no es válido. Corrígelo en su ficha.' };
  }

  // La ficha puede tener el número con otro formato que el de WhatsApp.
  const variants = phoneLookupVariants(wa, phone);
  const found = await prisma.whatsAppConversation.findMany({
    where: { shopId, phoneNumber: { in: variants } },
    orderBy: { lastActivityAt: 'desc' },
    select: { id: true, phoneNumber: true, humanTakerId: true },
  });
  const existing = found.find((c) => c.phoneNumber === wa) ?? found[0];
  if (existing) return (await canSeeConversation(prisma, user, existing)) ? { ok: true, id: existing.id } : NOT_FOUND;

  const [client, appointment] = await Promise.all([
    prisma.client.findFirst({ where: { shopId, phoneNumber: { in: variants } }, select: { id: true } }),
    prisma.appointment.findFirst({ where: { shopId, clientWhatsApp: { in: variants } }, select: { id: true } }),
  ]);
  if (!client && !appointment) return NOT_FOUND;
  if (!(await canSeeConversation(prisma, user, { phoneNumber: wa }))) return NOT_FOUND;

  // `upsert`: el paciente puede escribir, o alguien abrirla, en este mismo momento.
  const created = await prisma.whatsAppConversation.upsert({
    where: { phoneNumber_shopId: { phoneNumber: wa, shopId } },
    update: {},
    create: { shopId, phoneNumber: wa, stateJson: '{}' },
    select: { id: true },
  });
  return { ok: true, id: created.id };
}
