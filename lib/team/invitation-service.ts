/**
 * Invitaciones de equipo: crear, validar y aceptar.
 *
 * Recibe el cliente de Prisma como parámetro para que la suite de integración lo pruebe
 * contra una base real (aceptación concurrente, límites del plan, membresías).
 *
 * Por qué invitaciones y no «añadir por teléfono»: el alta anterior creaba un usuario
 * provisional con el teléfono y esperaba que esa persona iniciara sesión con él, pero el
 * login es por email. Al registrarse, la app no la reconocía y le creaba una clínica nueva.
 */

import { randomBytes } from 'node:crypto';
import type { PrismaClient, Prisma } from '@prisma/client';
import { PLAN_CATALOG } from '@/lib/billing/plans';
import {
  invitationStatus,
  planAllowsRole,
  type ChannelAvailability,
  type InvitationStatus,
} from './invitation-shared';

type Db = PrismaClient | Prisma.TransactionClient;

export const TEAM_INVITATION_PURPOSE = 'team_invitation';

/** 192 bits aleatorios en base64url: el enlace es la credencial de la invitación. */
export function generateInvitationCode(): string {
  return randomBytes(24).toString('base64url');
}

/**
 * El email solo se ofrece cuando alguien lo ha configurado de verdad: clave de Resend y
 * remitente de un dominio verificado. Con solo la clave, Resend rechaza los envíos.
 */
export function isEmailDeliveryConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.RESEND_API_KEY?.trim() && env.TRANSACTIONAL_EMAIL_FROM?.trim());
}

export interface ShopChannelFlags {
  whatsappConnected: boolean;
  templateApproved: boolean;
  emailConfigured: boolean;
}

export function computeChannelAvailability(
  contact: { phone?: string | null; email?: string | null },
  flags: ShopChannelFlags,
): ChannelAvailability {
  let whatsappAuto: ChannelAvailability['whatsapp_auto'];
  if (!flags.whatsappConnected) {
    whatsappAuto = { available: false, reason: 'Conecta el WhatsApp de la clínica para enviarla automáticamente.' };
  } else if (!flags.templateApproved) {
    whatsappAuto = { available: false, reason: 'La plantilla de invitación está pendiente de aprobación por Meta.' };
  } else if (!contact.phone) {
    whatsappAuto = { available: false, reason: 'Añade el teléfono de la persona.' };
  } else {
    whatsappAuto = { available: true };
  }

  let email: ChannelAvailability['email'];
  if (!flags.emailConfigured) {
    email = { available: false, reason: 'El envío de emails aún no está activado en IAEVA.' };
  } else if (!contact.email) {
    email = { available: false, reason: 'Añade el email de la persona.' };
  } else {
    email = { available: true };
  }

  return {
    link: { available: true },
    whatsapp_manual: { available: true },
    whatsapp_auto: whatsappAuto,
    email,
  };
}

export async function loadShopChannelFlags(db: Db, shopId: string): Promise<ShopChannelFlags> {
  const [shop, template] = await Promise.all([
    db.shop.findUnique({
      where: { id: shopId },
      select: { whatsappProvider: true, metaPhoneNumberId: true, metaAccessToken: true, twilioAccountSid: true },
    }),
    db.whatsAppTemplate.findFirst({
      where: { shopId, purpose: TEAM_INVITATION_PURPOSE, status: 'APPROVED' },
      select: { id: true },
    }),
  ]);
  const whatsappConnected = Boolean(
    shop &&
      (shop.whatsappProvider === 'TWILIO'
        ? shop.twilioAccountSid
        : shop.metaPhoneNumberId && shop.metaAccessToken),
  );
  return { whatsappConnected, templateApproved: Boolean(template), emailConfigured: isEmailDeliveryConfigured() };
}

const STATUS_ERRORS: Record<Exclude<InvitationStatus, 'pending'> | 'not_found', { httpStatus: number; error: string }> = {
  not_found: { httpStatus: 404, error: 'Esta invitación no existe. Revisa el enlace o pide a la clínica que te la reenvíe.' },
  accepted: { httpStatus: 410, error: 'Esta invitación ya se usó. Si es tuya, inicia sesión.' },
  revoked: { httpStatus: 410, error: 'La clínica anuló esta invitación.' },
  expired: { httpStatus: 410, error: 'Esta invitación caducó. Pide a la clínica que te la reenvíe.' },
};

export async function findInvitationByCode(db: Db, code: string) {
  if (!code || code.length > 128) return null;
  return db.invitation.findUnique({
    where: { code },
    include: { shop: { select: { id: true, name: true, plan: true } } },
  });
}

export type InvitationCheck =
  | { ok: true; invitation: NonNullable<Awaited<ReturnType<typeof findInvitationByCode>>> }
  | { ok: false; status: Exclude<InvitationStatus, 'pending'> | 'not_found'; httpStatus: number; error: string };

export async function checkInvitation(db: Db, code: string, now = new Date()): Promise<InvitationCheck> {
  const invitation = await findInvitationByCode(db, code);
  if (!invitation) return { ok: false, status: 'not_found', ...STATUS_ERRORS.not_found };
  const status = invitationStatus(invitation, now);
  if (status !== 'pending') return { ok: false, status, ...STATUS_ERRORS[status] };
  return { ok: true, invitation };
}

/** Nombre comparable: sin tratamiento, tildes ni mayúsculas. */
const personKey = (name: string | null | undefined) =>
  (name ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/^\s*(dr|dra|lic|licda|lcdo|lcda|od)\b\.?\s*/, '').replace(/\s+/g, ' ').trim();

/** Plazas de profesional libres en el plan. Los otros roles no cuentan para el límite. */
export async function professionalSeatAvailable(db: Db, shopId: string, plan: string): Promise<boolean> {
  const max = PLAN_CATALOG[plan as keyof typeof PLAN_CATALOG]?.maxProfessionals ?? PLAN_CATALOG.SOLO.maxProfessionals;
  if (max === Infinity) return true;
  const current = await db.membership.count({ where: { shopId, role: 'PROFESSIONAL' } });
  return current < max;
}

/**
 * Enlaza la cuenta con su profesional de la agenda, o lo crea. Sin ese enlace un profesional
 * no ve ninguna cita (lib/auth/scope.ts).
 */
export async function ensureProfessional(
  db: Db,
  p: { shopId: string; userId: string; knownAs?: string | null; name?: string | null },
): Promise<void> {
  const linked = await db.professional.findFirst({ where: { shopId: p.shopId, userId: p.userId }, select: { id: true } });
  if (linked) return;
  // Puede estar ya en la agenda, con citas y horario, pero sin cuenta. Se compara con el
  // nombre que escribió la clínica, no con el que se pone quien acepta la invitación. Si hay
  // dos iguales no se adivina.
  const wanted = personKey(p.knownAs);
  const inAgenda = wanted
    ? (await db.professional.findMany({ where: { shopId: p.shopId, userId: null }, select: { id: true, name: true } }))
        .filter((x) => personKey(x.name) === wanted)
    : [];
  if (inAgenda.length === 1) {
    await db.professional.update({ where: { id: inAgenda[0].id }, data: { userId: p.userId } });
    return;
  }
  await db.professional.create({
    data: { shopId: p.shopId, userId: p.userId, name: p.name?.trim() || p.knownAs?.trim() || 'Profesional' },
  });
}

export type AcceptResult =
  | { ok: true; shopId: string; shopName: string; role: string }
  | { ok: false; httpStatus: number; error: string };

/**
 * Une al usuario (ya existente en la tabla User) a la clínica de la invitación.
 * La invitación se reclama con un UPDATE condicional: dos aceptaciones simultáneas no
 * crean dos membresías.
 */
export async function acceptInvitation(
  db: PrismaClient,
  p: { code: string; userId: string; userEmail?: string | null; userName?: string | null; now?: Date },
): Promise<AcceptResult> {
  const now = p.now ?? new Date();
  const check = await checkInvitation(db, p.code, now);
  if (!check.ok) return { ok: false, httpStatus: check.httpStatus, error: check.error };
  const inv = check.invitation;

  if (inv.email && inv.email.toLowerCase() !== (p.userEmail ?? '').toLowerCase()) {
    return { ok: false, httpStatus: 403, error: `Esta invitación es para ${inv.email}. Entra con esa cuenta.` };
  }

  const existing = await db.membership.findFirst({ where: { userId: p.userId, shopId: inv.shopId }, select: { id: true } });
  if (existing) return { ok: false, httpStatus: 409, error: 'Ya formas parte de esta clínica.' };

  if (!planAllowsRole(inv.shop.plan, inv.role)) {
    return { ok: false, httpStatus: 403, error: 'El plan actual de la clínica no admite este rol. Avísale para que lo amplíe.' };
  }
  if (inv.role === 'PROFESSIONAL' && !(await professionalSeatAvailable(db, inv.shopId, inv.shop.plan))) {
    return { ok: false, httpStatus: 403, error: 'La clínica alcanzó el límite de profesionales de su plan. Avísale para que lo amplíe.' };
  }

  const claimed = await db.$transaction(async (tx) => {
    const claim = await tx.invitation.updateMany({
      where: { id: inv.id, isUsed: false, revokedAt: null, expiresAt: { gt: now } },
      data: { isUsed: true, acceptedAt: now, acceptedByUserId: p.userId },
    });
    if (claim.count === 0) return false;
    await tx.membership.create({ data: { userId: p.userId, shopId: inv.shopId, role: inv.role } });
    if (inv.role === 'PROFESSIONAL' || inv.role === 'TEAM_LEADER') {
      await ensureProfessional(tx, { shopId: inv.shopId, userId: p.userId, knownAs: inv.name, name: p.userName });
    }
    return true;
  });

  if (!claimed) return { ok: false, ...STATUS_ERRORS.accepted };
  return { ok: true, shopId: inv.shopId, shopName: inv.shop.name, role: inv.role };
}
