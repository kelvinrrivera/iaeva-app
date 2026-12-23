import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, authErrorResponse, requireRole } from '@/lib/auth-middleware';
import { CLINIC_MANAGER_ROLES } from '@/lib/auth/route-roles';
import { syncAllAppointments, syncGoogleCalendar, getCalendarList } from '@/lib/integrations/google-calendar';

/**
 * POST - Trigger manual sync
 */
export async function POST(request: NextRequest) {
  try {
    const user = await requireRole(request, CLINIC_MANAGER_ROLES);

    if (!user.shopId) {
      return NextResponse.json(
        { error: 'No shop selected' },
        { status: 400 }
      );
    }

    const read = await syncGoogleCalendar(user.shopId);
    if (!read.ok) {
      return NextResponse.json({ success: false, error: read.error }, { status: 502 });
    }
    const results = await syncAllAppointments(user.shopId);

    return NextResponse.json({
      success: true,
      results,
      busy: read.skipped ? 0 : read.busy,
    });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    console.error('Error syncing calendar:', error);
    return NextResponse.json(
      { error: 'Failed to sync calendar' },
      { status: 500 }
    );
  }
}

/**
 * GET - Get list of user's calendars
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

    const calendars = await getCalendarList(user.shopId);

    return NextResponse.json({ calendars });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    console.error('Error fetching calendars:', error);
    return NextResponse.json(
      { error: 'Failed to fetch calendars' },
      { status: 500 }
    );
  }
}
