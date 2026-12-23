import { NextRequest, NextResponse } from 'next/server';
import { encryptSecret } from '@/lib/security/secret-box';
import { getTokensFromCode, syncGoogleCalendar } from '@/lib/integrations/google-calendar';
import { prisma } from '@/lib/db';

import { type AuthenticatedUser, withAuthAndRole } from '@/lib/auth-middleware';
import { CLINIC_MANAGER_ROLES } from '@/lib/auth/route-roles';
export async function GET(request: NextRequest) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
  try {
    const searchParams = request.nextUrl.searchParams;
    const code = searchParams.get('code');
    const state = searchParams.get('state');
    const error = searchParams.get('error');

    if (error) {
      return NextResponse.redirect(
        new URL(`/dashboard/settings?calendar_error=${error}`, request.url)
      );
    }

    if (!code) {
      return NextResponse.redirect(
        new URL('/dashboard/settings?calendar_error=no_code', request.url)
      );
    }

    if (!state) {
      return NextResponse.redirect(
        new URL('/dashboard/settings?calendar_error=missing_state', request.url)
      );
    }

    // El state se valida ANTES de canjear el código: pedirle tokens a Google para una
    // petición que no vamos a aceptar regala un refresh token a quien lanzó el ataque.
    const shop = await prisma.shop.findFirst({
      where: { googleOauthState: state },
      select: { id: true, googleOauthStateExpiresAt: true },
    });

    if (!shop) {
      return NextResponse.redirect(
        new URL('/dashboard/settings?calendar_error=invalid_state', request.url)
      );
    }

    if (
      !shop.googleOauthStateExpiresAt ||
      shop.googleOauthStateExpiresAt.getTime() < Date.now()
    ) {
      // Caducado: se limpia para que no quede colgando.
      await prisma.shop.update({
        where: { id: shop.id },
        data: { googleOauthState: null, googleOauthStateExpiresAt: null },
      });
      return NextResponse.redirect(
        new URL('/dashboard/settings?calendar_error=state_expired', request.url)
      );
    }

    // Uso único: se consume con compare-and-swap. Si dos callbacks llegan a la vez —o
    // alguien reenvía el enlace—, solo el primero encuentra el state y sigue.
    const consumed = await prisma.shop.updateMany({
      where: { id: shop.id, googleOauthState: state },
      data: { googleOauthState: null, googleOauthStateExpiresAt: null },
    });

    if (consumed.count !== 1) {
      return NextResponse.redirect(
        new URL('/dashboard/settings?calendar_error=state_already_used', request.url)
      );
    }

    // Ya con el state consumido, se canjea el código.
    const { refreshToken } = await getTokensFromCode(code);

    // Update shop with refresh token and enable sync
    await prisma.shop.update({
      where: { id: shop.id },
      data: {
        // DEF-007: no se guarda en claro.
        googleCalendarRefreshToken: encryptSecret(refreshToken, {
          shopId: shop.id, field: 'googleCalendarRefreshToken',
        }),
        googleCalendarSyncEnabled: true,
        googleCalendarSyncDirection: 'BIDIRECTIONAL',
        // `language` ya no se toca: es el idioma con el que el bot escribe a los
        // pacientes, no un almacén temporal.
      },
    });

    // Primera lectura ya: hasta que se lee, el asistente no sabe qué está ocupado.
    await syncGoogleCalendar(shop.id);

    return NextResponse.redirect(
      new URL('/dashboard/settings?calendar_success=connected', request.url)
    );
  } catch (error) {
    console.error('Error in calendar callback:', error);
    return NextResponse.redirect(
      new URL('/dashboard/settings?calendar_error=failed', request.url)
    );
  }
}, request as any, CLINIC_MANAGER_ROLES);
}
