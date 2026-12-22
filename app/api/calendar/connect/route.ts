import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse, requireRole } from '@/lib/auth-middleware';
import { CLINIC_MANAGER_ROLES } from '@/lib/auth/route-roles';
import { getAuthUrl } from '@/lib/integrations/google-calendar';
import { prisma } from '@/lib/db';
import crypto from 'crypto';

export async function POST(request: NextRequest) {
  try {
    const user = await requireRole(request, CLINIC_MANAGER_ROLES);

    if (!user.shopId) {
      return NextResponse.json(
        { error: 'No shop selected' },
        { status: 400 }
      );
    }

    // State de uso único contra CSRF (T18). 32 bytes: el valor viaja en una URL que
    // queda en el historial del navegador y en los logs de Google.
    const state = crypto.randomBytes(32).toString('hex');

    // Campo propio, con caducidad. Antes se guardaba en `language` —el idioma con el que
    // el bot escribe a los pacientes—, así que conectar el calendario lo sobrescribía.
    await prisma.shop.update({
      where: { id: user.shopId },
      data: {
        googleOauthState: state,
        // 10 minutos: lo que tarda una persona en autorizar. Un state sin plazo es un
        // vale de canje indefinido que queda en el historial del navegador.
        googleOauthStateExpiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });

    // Generate authorization URL
    const authUrl = getAuthUrl(state);

    return NextResponse.json({ authUrl });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    console.error('Error initiating calendar connect:', error);
    return NextResponse.json(
      { error: 'Failed to initiate calendar connection' },
      { status: 500 }
    );
  }
}
