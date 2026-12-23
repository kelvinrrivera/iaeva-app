import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, authErrorResponse, requireRole } from '@/lib/auth-middleware';
import { CLINIC_MANAGER_ROLES } from '@/lib/auth/route-roles';
import { prisma } from '@/lib/db';
import { syncGoogleCalendar } from '@/lib/integrations/google-calendar';
import { clearGoogleBusy } from '@/lib/integrations/google-busy';

/**
 * GET - Get calendar settings
 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);

    if (!user.shopId) {
      return NextResponse.json(
        { error: 'No shop selected' },
        { status: 400 }
      );
    }

    const shop = await prisma.shop.findUnique({
      where: { id: user.shopId },
      select: {
        googleCalendarSyncEnabled: true,
        googleCalendarId: true,
        googleCalendarSyncDirection: true,
        googleCalendarProfessionalId: true,
        googleCalendarSyncedAt: true,
        googleCalendarSyncError: true,
        icsToken: true,
      },
    });

    // Para elegir de quién es el calendario conectado.
    const professionals = await prisma.professional.findMany({
      where: { shopId: user.shopId }, select: { id: true, name: true }, orderBy: { name: 'asc' },
    });

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://iaeva.com';

    // El enlace del feed da acceso a las citas de todos los pacientes: solo dueños y
    // responsables (seguridad 2026-12-22, M2).
    const canSeeFeed = !!user.role && CLINIC_MANAGER_ROLES.includes(user.role);
    const icsToken = canSeeFeed ? shop?.icsToken || null : null;
    const { icsToken: _omit, ...settings } = shop ?? { icsToken: null };

    return NextResponse.json({
      connected: !!shop?.googleCalendarSyncEnabled,
      settings: shop ? settings : null,
      professionals,
      icsToken,
      icsFeedUrl: icsToken ? `${baseUrl}/api/calendar/feed/${icsToken}` : null,
    });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    console.error('Error fetching calendar settings:', error);
    return NextResponse.json(
      { error: 'Failed to fetch calendar settings' },
      { status: 500 }
    );
  }
}

/**
 * PUT - Update calendar settings
 */
export async function PUT(request: NextRequest) {
  try {
    const user = await requireRole(request, CLINIC_MANAGER_ROLES);

    if (!user.shopId) {
      return NextResponse.json(
        { error: 'No shop selected' },
        { status: 400 }
      );
    }

    const body = await request.json();
    const { enabled, calendarId, direction, professionalId } = body;

    if (direction && !['PUSH', 'PULL', 'BIDIRECTIONAL'].includes(direction)) {
      return NextResponse.json({ error: 'Dirección no válida' }, { status: 400 });
    }
    // Solo alguien del equipo de esta clínica puede ser el dueño del calendario.
    if (professionalId) {
      const pro = await prisma.professional.findFirst({
        where: { id: String(professionalId), shopId: user.shopId }, select: { id: true },
      });
      if (!pro) return NextResponse.json({ error: 'Profesional no encontrado' }, { status: 404 });
    }

    await prisma.shop.update({
      where: { id: user.shopId },
      data: {
        googleCalendarSyncEnabled: enabled,
        googleCalendarId: calendarId || null,
        googleCalendarSyncDirection: direction || 'BIDIRECTIONAL',
        ...(professionalId !== undefined ? { googleCalendarProfessionalId: professionalId || null } : {}),
      },
    });

    if (!enabled || direction === 'PUSH') await clearGoogleBusy(prisma, user.shopId);
    else await syncGoogleCalendar(user.shopId);

    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    console.error('Error updating calendar settings:', error);
    return NextResponse.json(
      { error: 'Failed to update calendar settings' },
      { status: 500 }
    );
  }
}

/**
 * DELETE - Disconnect calendar
 */
export async function DELETE(request: NextRequest) {
  try {
    const user = await requireRole(request, CLINIC_MANAGER_ROLES);

    if (!user.shopId) {
      return NextResponse.json(
        { error: 'No shop selected' },
        { status: 400 }
      );
    }

    await prisma.shop.update({
      where: { id: user.shopId },
      data: {
        googleCalendarSyncEnabled: false,
        googleCalendarRefreshToken: null,
        googleCalendarId: null,
        googleCalendarSyncDirection: null,
        googleCalendarProfessionalId: null,
        googleCalendarSyncedAt: null,
        googleCalendarSyncError: null,
      },
    });
    await clearGoogleBusy(prisma, user.shopId);

    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    console.error('Error disconnecting calendar:', error);
    return NextResponse.json(
      { error: 'Failed to disconnect calendar' },
      { status: 500 }
    );
  }
}
