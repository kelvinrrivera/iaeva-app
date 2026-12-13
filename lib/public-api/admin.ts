/**
 * Rutas del panel para gestionar la integración (claves y webhooks). Solo administradores
 * de la clínica: una clave de API da acceso a toda la agenda y a los pacientes.
 */

import type { NextRequest } from 'next/server';
import type { Role } from '@prisma/client';
import { withAuthAndRole, type AuthenticatedUser } from '@/lib/auth-middleware';
import { ApiError, errorResponse } from './http';

const ADMIN_ROLES: Role[] = ['ORG_ADMIN', 'SUPER_ADMIN'];

export function adminRoute<P = Record<string, string>>(
  handler: (args: { req: Request; user: AuthenticatedUser & { shopId: string }; params: P }) => Promise<Response>,
) {
  return async (req: Request, route?: { params?: Promise<P> }) =>
    withAuthAndRole(async (user) => {
      try {
        if (!user.shopId) throw new ApiError(403, 'forbidden', 'Sin clínica activa.');
        const params = (route?.params ? await route.params : {}) as P;
        return await handler({ req, user: user as AuthenticatedUser & { shopId: string }, params });
      } catch (e) {
        return errorResponse(e, 'panel');
      }
    }, req as NextRequest, ADMIN_ROLES);
}
