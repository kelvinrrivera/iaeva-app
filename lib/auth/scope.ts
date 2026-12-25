/**
 * Qué parte de la clínica ve cada persona.
 *
 * Un PROFESSIONAL ve solo lo suyo: sus citas, los pacientes que tienen cita con él y las
 * conversaciones de esos pacientes o las que le han asignado. Son datos de salud: que otro
 * compañero atienda a alguien no le da motivo para verlo. Los demás roles no se limitan aquí.
 *
 * `null` significa «sin límite». Una lista vacía significa «nada», y es lo que ve un
 * profesional cuya cuenta no está enlazada a nadie de la agenda: falla cerrado.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { normalizePhone, phoneLookupVariants } from '@/lib/phone';

export interface ScopedUser {
  id: string;
  shopId?: string | null;
  role?: string | null;
  viewProfessionalId?: string | null;
}

type Db = Pick<PrismaClient, 'professional' | 'appointment' | 'shop'>;
export type OwnIds = string[] | null;

/** Pacientes distintos, del más reciente al más antiguo, con los que se filtra la bandeja. */
const MAX_INBOX_PATIENTS = 3000;

export async function ownProfessionalIds(db: Pick<PrismaClient, 'professional'>, user: ScopedUser): Promise<OwnIds> {
  if (user.role !== 'PROFESSIONAL') return null;
  if (!user.shopId) return [];
  const rows = await db.professional.findMany({
    where: { shopId: user.shopId, ...(user.viewProfessionalId ? { id: user.viewProfessionalId } : { userId: user.id }) },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export const appointmentScope = (ids: OwnIds): Prisma.AppointmentWhereInput => (ids ? { professionalId: { in: ids } } : {});

export const clientScope = (ids: OwnIds): Prisma.ClientWhereInput =>
  ids ? { appointments: { some: { professionalId: { in: ids } } } } : {};

export const professionalScope = (ids: OwnIds): Prisma.ProfessionalWhereInput => (ids ? { id: { in: ids } } : {});

export const ownsProfessional = (ids: OwnIds, professionalId: string): boolean => !ids || ids.includes(professionalId);

/** ¿Ese número es de un paciente suyo? */
async function isOwnPatientPhone(db: Db, shopId: string, ids: string[], phone: string): Promise<boolean> {
  if (ids.length === 0) return false;
  const variants = phoneLookupVariants(phone.replace(/\D/g, ''), phone);
  const own = await db.appointment.findFirst({
    where: {
      shopId,
      professionalId: { in: ids },
      OR: [{ clientWhatsApp: { in: variants } }, { client: { phoneNumber: { in: variants } } }],
    },
    select: { id: true },
  });
  return !!own;
}

/** ¿Puede ver esta conversación? La suya asignada o la de un paciente suyo. */
export async function canSeeConversation(
  db: Db,
  user: ScopedUser,
  conv: { phoneNumber: string; humanTakerId?: string | null },
): Promise<boolean> {
  const ids = await ownProfessionalIds(db, user);
  if (!ids) return true;
  if (conv.humanTakerId === user.id) return true;
  return isOwnPatientPhone(db, user.shopId!, ids, conv.phoneNumber);
}

/** Lo mismo como filtro de consulta, para la lista. `null` = sin límite. */
export async function conversationScope(db: Db, user: ScopedUser): Promise<Prisma.WhatsAppConversationWhereInput | null> {
  const ids = await ownProfessionalIds(db, user);
  if (!ids) return null;
  if (!user.shopId || ids.length === 0) return { humanTakerId: user.id };
  const [shop, rows] = await Promise.all([
    db.shop.findUnique({ where: { id: user.shopId }, select: { country: true } }),
    db.appointment.findMany({
      where: { shopId: user.shopId, professionalId: { in: ids } },
      distinct: ['clientWhatsApp'],
      orderBy: { startTime: 'desc' },
      take: MAX_INBOX_PATIENTS,
      select: { clientWhatsApp: true, client: { select: { phoneNumber: true } } },
    }),
  ]);
  const phones = new Set<string>();
  for (const r of rows) {
    for (const raw of [r.clientWhatsApp, r.client?.phoneNumber]) {
      if (!raw) continue;
      const wa = normalizePhone(raw, shop?.country);
      for (const v of wa ? phoneLookupVariants(wa, raw) : [raw]) phones.add(v);
    }
  }
  return { OR: [{ humanTakerId: user.id }, { phoneNumber: { in: [...phones] } }] };
}
