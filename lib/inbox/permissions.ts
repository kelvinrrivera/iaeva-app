/**
 * Permisos de la bandeja (T45).
 *
 * El plan lo dice de forma que no admite interpretación: **«un conversationId conocido no
 * autoriza acceso»** y «el filtrado del navegador no es seguridad».
 *
 * Por eso toda comprobación de este módulo empieza por releer la conversación **filtrando
 * por `shopId`**, y ninguna función acepta que quien llama ya haya comprobado algo. Un id
 * de conversación aparece en una URL; que alguien lo tenga no dice nada sobre si puede
 * verla.
 *
 * ## Por qué se relee siempre
 *
 * Una sesión puede haber perdido la membresía entre que cargó la página y pulsó enviar. El
 * plan lo pide expresamente en T46 («revocar acceso al expirar sesión/cambiar rol»), y la
 * única forma de cumplirlo es no fiarse de lo que se comprobó al abrir.
 */

import type { PrismaClient } from '@prisma/client';
import type { Role } from '@prisma/client';
import { canSeeConversation } from '@/lib/auth/scope';

/** Quién puede abrir la bandeja. */
export const INBOX_ROLES: readonly Role[] = [
  'SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER', 'PROFESSIONAL', 'RECEPTIONIST',
];

/**
 * Quién puede escribir al paciente.
 *
 * Misma lista: un profesional que atiende puede responder. Lo que **no** da el rol es
 * saltarse la ventana de 24 h ni las cuotas, que se comprueban aparte y en servidor.
 */
export const REPLY_ROLES: readonly Role[] = [
  'SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER', 'PROFESSIONAL', 'RECEPTIONIST',
];

/** Quién puede reasignar a otra persona. Recepción incluida: pasar un paciente a quien lo atiende es su trabajo. */
export const ASSIGN_ROLES: readonly Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER', 'RECEPTIONIST'];

export type InboxDenial =
  | 'NO_TENANT'
  | 'ROLE_FORBIDDEN'
  | 'NOT_FOUND'
  | 'NOT_OWNER';

export type InboxAccess =
  | { allowed: true; conversationId: string; shopId: string }
  | { allowed: false; code: InboxDenial; detail: string };

export interface InboxActor {
  id: string;
  /** `undefined` además de `null` porque así lo entrega `AuthenticatedUser`. */
  shopId?: string | null;
  role?: Role | null;
  /** «Ver como» profesional. */
  viewProfessionalId?: string | null;
}

/**
 * ¿Puede esta persona ver esta conversación?
 *
 * Devuelve `NOT_FOUND` tanto si la conversación no existe como si es de otra clínica.
 * **La diferencia no se revela**: distinguirlas convertiría la ruta en un detector de
 * conversaciones ajenas — probando ids se sabría cuáles existen en otras clínicas.
 */
export async function canAccessConversation(
  prisma: PrismaClient,
  actor: InboxActor,
  conversationId: string,
): Promise<InboxAccess> {
  if (!actor.shopId) {
    return { allowed: false, code: 'NO_TENANT', detail: 'La sesión no tiene clínica.' };
  }
  if (!actor.role || !INBOX_ROLES.includes(actor.role)) {
    return {
      allowed: false,
      code: 'ROLE_FORBIDDEN',
      detail: 'Este rol no tiene acceso a la bandeja.',
    };
  }

  // Se relee filtrando por shopId. Ver la nota de cabecera.
  const conv = await prisma.whatsAppConversation.findFirst({
    where: { id: conversationId, shopId: actor.shopId },
    select: { id: true, shopId: true, phoneNumber: true, humanTakerId: true },
  });

  // Un profesional solo abre las de sus pacientes o las que tiene asignadas. La de otro
  // responde lo mismo que una que no existe.
  if (!conv || !(await canSeeConversation(prisma, actor, conv))) {
    return {
      allowed: false,
      code: 'NOT_FOUND',
      detail: 'La conversación no existe en esta clínica.',
    };
  }

  return { allowed: true, conversationId: conv.id, shopId: conv.shopId };
}

/**
 * ¿Puede **escribir** al paciente en esta conversación?
 *
 * Más estricto que leer: exige tener la conversación aceptada, o que no la tenga nadie.
 *
 * El motivo es concreto: si dos recepcionistas responden a la vez, el paciente recibe dos
 * respuestas distintas al mismo mensaje y no sabe cuál vale. Quien la aceptó la atiende.
 */
export async function canReplyToConversation(
  prisma: PrismaClient,
  actor: InboxActor,
  conversationId: string,
): Promise<InboxAccess> {
  const base = await canAccessConversation(prisma, actor, conversationId);
  if (!base.allowed) return base;

  if (!actor.role || !REPLY_ROLES.includes(actor.role)) {
    return {
      allowed: false,
      code: 'ROLE_FORBIDDEN',
      detail: 'Este rol no puede responder a pacientes.',
    };
  }

  const conv = await prisma.whatsAppConversation.findFirstOrThrow({
    where: { id: conversationId, shopId: actor.shopId! },
    select: { humanTakerId: true, controlMode: true },
  });

  // Sin responsable, cualquiera del equipo puede escribir; aceptar es lo que asigna.
  if (!conv.humanTakerId) return base;

  if (conv.humanTakerId !== actor.id) {
    return {
      allowed: false,
      code: 'NOT_OWNER',
      detail:
        'Otra persona tiene aceptada esta conversación. Pídele que te la transfiera ' +
        'para evitar que el paciente reciba dos respuestas distintas.',
    };
  }

  return base;
}

/** ¿Puede reasignar la conversación a otra persona? */
export function canAssign(actor: InboxActor): boolean {
  return !!actor.role && ASSIGN_ROLES.includes(actor.role);
}

/**
 * ¿Puede leer las notas privadas?
 *
 * Mismo criterio que ver la conversación. Las notas son internas, pero no son un nivel de
 * secreto distinto dentro del equipo: quien atiende necesita saber lo que ya se intentó.
 */
export async function canAccessNotes(
  prisma: PrismaClient,
  actor: InboxActor,
  conversationId: string,
): Promise<InboxAccess> {
  return canAccessConversation(prisma, actor, conversationId);
}
