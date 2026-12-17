/**
 * Resolución de tenant activo (T04).
 *
 * 01-ESPECIFICACION §5 define `resolveTenant(request)` como el punto que «produce
 * TenantContext desde credenciales verificadas, membresía activa y sede autorizada».
 *
 * Qué corrige respecto de `lib/auth-middleware.ts`
 * ------------------------------------------------
 * El middleware actual resuelve el tenant así:
 *
 *     // Get user's active shop (first one)
 *     let membership = await prisma.membership.findFirst({ where: { userId: user.id } });
 *
 * Tres problemas, los tres cubiertos por pruebas en
 * `tests/integration/tenant-resolution.test.ts`:
 *
 *  1. **«La primera» no es «la activa».** `findFirst` sin `orderBy` devuelve lo que
 *     PostgreSQL tenga a mano, y ese orden cambia tras un UPDATE. Alguien que trabaja en
 *     dos clínicas podía acabar operando sobre la equivocada sin pedir ningún cambio.
 *     Aquí, si hay más de una membresía activa y no se indica cuál, se exige elegir.
 *
 *  2. **No se podía revocar el acceso.** `Membership` no tenía estado; retirar el acceso
 *     obligaba a borrar la fila y perder la auditoría. Ahora se filtra por `status`.
 *
 *  3. **Suplantación por teléfono.** Si no había membresía por `userId`, el middleware
 *     buscaba un `User` por número de teléfono y usaba SU membresía. Un número reasignado
 *     por la operadora, o dos cuentas con el mismo número, daban acceso a la clínica
 *     ajena. Esa vía no se reimplementa: el plan exige «vinculación por teléfono/email
 *     solo tras prueba de titularidad», y esto no lo era.
 *
 * Este módulo no lee la sesión: recibe un `userId` ya verificado. Así la política es
 * testeable sin montar Supabase, y la verificación de credenciales queda donde
 * corresponde.
 */

import type { PrismaClient, Role } from '@prisma/client';

export interface TenantContext {
  /** Tenant activo. Todas las consultas de dominio deben filtrar por él. */
  shopId: string;
  /** Usuario autenticado. */
  userId: string;
  /** Rol **en este tenant**, no en otro donde la persona pueda tener más permisos. */
  role: Role;
  membershipId: string;
}

export type TenantResolutionFailure =
  | 'NO_MEMBERSHIP'
  | 'TENANT_SELECTION_REQUIRED'
  | 'FORBIDDEN';

export type TenantResolution =
  | { ok: true; context: TenantContext }
  | {
      ok: false;
      code: TenantResolutionFailure;
      /** Solo en TENANT_SELECTION_REQUIRED: entre cuáles debe elegir la persona. */
      availableShopIds?: string[];
    };

export interface ResolveTenantInput {
  /** Identidad ya verificada por la capa de autenticación. */
  userId: string;
  /** Tenant solicitado explícitamente (cabecera, selector o ruta). */
  requestedShopId?: string;
  /**
   * Teléfono de la sesión. Se acepta por compatibilidad de firma, pero **no se usa** para
   * resolver membresías: era la vía de suplantación descrita arriba.
   */
  phone?: string;
}

/** Una clínica entre las que la persona puede elegir. */
export interface AvailableMembership {
  shopId: string;
  shopName: string;
  role: Role;
}

/**
 * Lista las clínicas donde la persona tiene membresía **activa**.
 *
 * Alimenta el selector de clínica del dashboard. Es deliberadamente independiente del
 * tenant activo: se consulta justo cuando **todavía no hay** tenant resuelto, porque hay
 * varias membresías y falta elegir. Si dependiera del tenant activo, no habría forma de
 * salir de ese estado.
 *
 * Solo devuelve datos de clínicas donde la persona participa. El orden es estable para
 * que el selector no reordene sus opciones entre recargas: una lista que se reordena
 * invita a pulsar la opción equivocada.
 */
export async function listActiveMemberships(
  prisma: PrismaClient,
  userId: string,
): Promise<AvailableMembership[]> {
  if (!userId) return [];

  const memberships = await prisma.membership.findMany({
    where: { userId, status: 'ACTIVE', role: { not: 'CUSTOMER' } },
    select: { shopId: true, role: true, shop: { select: { name: true } } },
    orderBy: { shopId: 'asc' },
  });

  return memberships.map((m) => ({
    shopId: m.shopId,
    shopName: m.shop?.name ?? '',
    role: m.role,
  }));
}

/**
 * Resuelve el tenant activo de una petición.
 *
 * Falla cerrado: ante cualquier ambigüedad devuelve un fallo en lugar de adivinar.
 */
export async function resolveTenant(
  prisma: PrismaClient,
  input: ResolveTenantInput,
): Promise<TenantResolution> {
  const { userId, requestedShopId } = input;

  if (!userId) return { ok: false, code: 'NO_MEMBERSHIP' };

  // Solo membresías ACTIVE autorizan. SUSPENDED y REVOKED conservan el historial pero
  // no dan acceso. CUSTOMER es un paciente registrado, no personal: no abre el panel ni
  // sus APIs (E2E-C1: un paciente leía la lista de pacientes de la clínica).
  const memberships = await prisma.membership.findMany({
    where: { userId, status: 'ACTIVE', role: { not: 'CUSTOMER' } },
    select: { id: true, shopId: true, role: true },
    // Orden estable para que el resultado sea reproducible, aunque con varias membresías
    // se exija elección: un orden indefinido dificulta además depurar incidencias.
    orderBy: { shopId: 'asc' },
  });

  if (memberships.length === 0) return { ok: false, code: 'NO_MEMBERSHIP' };

  if (requestedShopId) {
    const match = memberships.find((m) => m.shopId === requestedShopId);
    // Sin membresía activa en el tenant pedido: FORBIDDEN tanto si el shop no existe como
    // si existe pero es de otro. No se distingue, para no revelar qué clínicas existen.
    if (!match) return { ok: false, code: 'FORBIDDEN' };

    return {
      ok: true,
      context: {
        shopId: match.shopId,
        userId,
        role: match.role,
        membershipId: match.id,
      },
    };
  }

  if (memberships.length > 1) {
    return {
      ok: false,
      code: 'TENANT_SELECTION_REQUIRED',
      availableShopIds: memberships.map((m) => m.shopId),
    };
  }

  const only = memberships[0];
  return {
    ok: true,
    context: {
      shopId: only.shopId,
      userId,
      role: only.role,
      membershipId: only.id,
    },
  };
}
