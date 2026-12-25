/**
 * Authorization Middleware for API Routes
 *
 * This module provides a centralized authorization system for protecting
 * API routes and ensuring proper access control.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createRouteHandlerClient } from '@/lib/supabase/server';
import type { Role } from '@prisma/client';
import { cookies } from 'next/headers';
import { resolveTenant } from '@/lib/tenancy/context';
import { verifiedSessionUser } from '@/lib/auth/session-user';
import { VIEW_AS_COOKIE, effectiveView } from '@/lib/auth/view-as';
import { receptionMayCall } from '@/lib/auth/reception-access';
import { ACTIVE_SHOP_COOKIE, pickRequestedShopId } from '@/lib/tenancy/active-shop-server';

/**
 * Authenticated user with shop info
 */
export interface AuthenticatedUser {
  id: string;
  email: string;
  phone: string;
  name?: string | null;
  shopId?: string | null;
  /** Rol con el que se autoriza. En «Ver como» es el de la vista, no el real. */
  role?: Role | null;
  /** Rol de la membresía. Solo para entrar y salir de «Ver como»; no autoriza nada más. */
  realRole?: Role | null;
  /** En «Ver como» profesional, de quién es la agenda que se ve. Lo usa `lib/auth/scope.ts`. */
  viewProfessionalId?: string | null;
}

/**
 * Verify user authentication and return user info
 *
 * @param request - NextRequest object
 * @returns AuthenticatedUser with id, email, and optional shopId
 * @throws Error if not authenticated
 */
export async function requireAuth(request: NextRequest): Promise<AuthenticatedUser> {
  const supabase = await createRouteHandlerClient();

  // E2E-M12: claims verificados en local en lugar de `getUser` por red en cada petición.
  const user = await verifiedSessionUser(supabase as never);

  if (!user) {
    throw new Error('Unauthorized');
  }

  const { prisma } = await import('@/lib/db');

  // El tenant se resuelve en `resolveAuthenticatedTenant`, que delega en
  // `lib/tenancy/context.ts`. La clínica pedida llega por cabecera explícita o, si no, por
  // la cookie del selector (E2E-H5). Ninguna de las dos es credencial: se contrasta con
  // una membresía activa. `request.headers` puede no existir si el llamador pasa un
  // objeto parcial; leerlo a ciegas convertiría eso en un 500.
  const cookieStore = await cookies();
  const requestedShopId = pickRequestedShopId({
    header: request?.headers?.get?.(ACTIVE_SHOP_HEADER),
    cookie: cookieStore.get(ACTIVE_SHOP_COOKIE)?.value,
  });

  const { shopId, role: realRole } = await resolveAuthenticatedTenant(prisma, {
    userId: user.id,
    requestedShopId,
  });

  if (!shopId) {
    // Sin identificadores de persona en el log: un correo en los registros es un dato
    // personal que no hace falta para diagnosticar esto.
    console.warn('[requireAuth] Sin membresía activa resuelta para la sesión');
  }

  const view = effectiveView(realRole, { userId: user.id, shopId }, cookieStore.get(VIEW_AS_COOKIE)?.value);

  // Recepción solo entra en su lista cerrada de rutas. Aquí, y no en cada ruta, para que una
  // ruta nueva quede cerrada sin que nadie tenga que acordarse.
  if (view.role === 'RECEPTIONIST' && !receptionMayCall(request)) throw new Error('Forbidden');

  return {
    id: user.id,
    email: user.email,
    phone: user.phone,
    name: user.name,
    shopId,
    ...view,
    realRole,
  };
}

/** Cabecera con la que el cliente indica sobre qué clínica quiere operar. */
export const ACTIVE_SHOP_HEADER = 'x-iaeva-shop-id';

/**
 * Resuelve el tenant y el rol de una sesión ya autenticada.
 *
 * Sustituye a la resolución anterior, que tenía dos defectos registrados:
 *
 * **DEF-003 (P0) — suplantación por teléfono.** Si no había membresía por `userId`, se
 * buscaba *otro* usuario por número de teléfono y se usaba SU membresía. Compartir número
 * —una reasignación de la operadora, el número de recepción— daba acceso a la clínica
 * ajena con su rol, `ORG_ADMIN` incluido. Esa vía **no se reimplementa**: el plan exige
 * «vinculación por teléfono/email solo tras prueba de titularidad», y una coincidencia de
 * número no lo es.
 *
 * **DEF-004 — tenant indeterminado.** `findFirst` sin `orderBy` devolvía lo que
 * PostgreSQL tuviera a mano, y ese orden cambia tras un `UPDATE`. Quien trabaja en dos
 * clínicas podía acabar operando sobre la equivocada.
 *
 * Además, ahora solo cuentan las membresías `ACTIVE`: una revocada deja de autorizar en la
 * siguiente operación, conservando el historial (SEC-02).
 *
 * Compatibilidad: `AuthenticatedUser.shopId` es `string | null`, así que cuando hay varias
 * membresías activas y el cliente no indica cuál, se devuelve `null` en lugar de adivinar.
 * El llamador lo trata como «sin acceso», que es el comportamiento seguro; la selección
 * explícita viaja en la cabecera `x-iaeva-shop-id`.
 */
export async function resolveAuthenticatedTenant(
  prisma: PrismaClientLike,
  input: { userId: string; requestedShopId?: string; phone?: string },
): Promise<{ shopId: string | null; role: Role | null }> {
  const resolution = await resolveTenant(prisma as never, {
    userId: input.userId,
    requestedShopId: input.requestedShopId,
  });

  if (!resolution.ok) return { shopId: null, role: null };

  return {
    shopId: resolution.context.shopId,
    role: resolution.context.role,
  };
}

/** Forma mínima del cliente Prisma que necesita la resolución de tenant. */
type PrismaClientLike = Parameters<typeof resolveTenant>[0];

/**
 * Verify user has one of the required roles
 *
 * @param request - NextRequest object
 * @param roles - Array of allowed roles
 * @returns AuthenticatedUser
 * @throws Error if not authenticated or insufficient permissions
 */
export async function requireRole(
  request: NextRequest,
  roles: Role[]
): Promise<AuthenticatedUser> {
  const user = await requireAuth(request);

  if (!user.role || !roles.includes(user.role)) {
    throw new Error('Forbidden');
  }

  return user;
}

/**
 * Verify user has access to a specific shop
 *
 * @param request - NextRequest object
 * @param shopId - Shop ID to verify access to
 * @returns AuthenticatedUser
 * @throws Error if not authenticated or no access to shop
 */
export async function requireShopAccess(
  request: NextRequest,
  shopId: string
): Promise<AuthenticatedUser> {
  const user = await requireAuth(request);

  const { prisma } = await import('@/lib/db');

  // SEC-02: solo una membresía ACTIVE autoriza. Sin este filtro, revocar el acceso de
  // alguien no surtía efecto aquí y la persona seguiría entrando en la clínica.
  const membership = await prisma.membership.findFirst({
    where: {
      userId: user.id,
      shopId: shopId,
      status: 'ACTIVE',
    },
  });

  if (!membership) {
    throw new Error('Forbidden');
  }

  return user;
}

/**
 * Higher-order function wrapper for authenticated route handlers
 *
 * @param handler - The route handler function that receives AuthenticatedUser
 * @param request - NextRequest object
 * @returns NextResponse
 *
 * @example
 * export async function GET(request: Request) {
 *   return withAuth(async (user: AuthenticatedUser) => {
 *     return NextResponse.json({ data: 'protected' });
 *   }, request as any);
 * }
 */
export async function withAuth(
  handler: (user: AuthenticatedUser) => Promise<Response>,
  request: NextRequest
): Promise<Response> {
  try {
    const user = await requireAuth(request);
    return await handler(user);
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return new NextResponse(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (error.message === 'Forbidden') {
      return new NextResponse(
        JSON.stringify({ error: 'Forbidden' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new NextResponse(
      JSON.stringify({ error: 'Internal Server Error' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

/**
 * Higher-order function wrapper for authenticated route handlers with role requirements
 *
 * @param handler - The route handler function that receives AuthenticatedUser
 * @param request - NextRequest object
 * @param roles - Array of allowed roles
 * @returns NextResponse
 *
 * @example
 * export async function POST(request: Request) {
 *   return withAuthAndRole(async (user: AuthenticatedUser) => {
 *     return NextResponse.json({ data: 'protected' });
 *   }, request as any, ['ORG_ADMIN', 'TEAM_LEADER']);
 * }
 */
export async function withAuthAndRole(
  handler: (user: AuthenticatedUser) => Promise<Response>,
  request: NextRequest,
  roles: Role[]
): Promise<Response> {
  try {
    const user = await requireRole(request, roles);
    return await handler(user);
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return new NextResponse(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (error.message === 'Forbidden') {
      return new NextResponse(
        JSON.stringify({ error: 'Forbidden - Insufficient permissions' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new NextResponse(
      JSON.stringify({ error: 'Internal Server Error' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

/**
 * Respuesta para un error de autenticación o permisos lanzado por `requireAuth`,
 * `requireRole` o `requireShopAccess`; `null` si el error es de otro tipo.
 *
 * Las rutas que llaman a esos helpers dentro de su propio try/catch respondían 500 a una
 * petición sin sesión (E2E-M8): el catch genérico se tragaba el «Unauthorized».
 */
export function authErrorResponse(error: unknown): Response | null {
  const message = error instanceof Error ? error.message : null;
  if (message === 'Unauthorized') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (message === 'Forbidden') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  return null;
}
