/**
 * Google Calendar Integration
 *
 * Handles OAuth flow and sync logic with Google Calendar API
 */

import { google } from 'googleapis';
import { decryptShopSecrets } from '@/lib/security/shop-secrets';
import { prisma } from '@/lib/db';
import { GOOGLE_BUSY_HORIZON_DAYS, reconcileGoogleBusy, type GoogleEvent } from './google-busy';

// OAuth2 configuration
const OAuth2 = google.auth.OAuth2;

function getOAuth2Client() {
  return new OAuth2(
    process.env.GOOGLE_CALENDAR_CLIENT_ID,
    process.env.GOOGLE_CALENDAR_CLIENT_SECRET,
    process.env.GOOGLE_CALENDAR_REDIRECT_URI || `${process.env.NEXT_PUBLIC_APP_URL}/api/calendar/callback`
  );
}

/**
 * Generate authorization URL for OAuth flow
 */
export function getAuthUrl(state: string): string {
  const oauth2Client = getOAuth2Client();

  return oauth2Client.generateAuthUrl({
    access_type: 'offline', // Required for refresh token
    scope: ['https://www.googleapis.com/auth/calendar.events'],
    state,
    prompt: 'consent', // Force consent to get refresh token
  });
}

/**
 * Exchange authorization code for tokens
 */
export async function getTokensFromCode(code: string): Promise<{
  accessToken: string;
  refreshToken: string;
}> {
  const oauth2Client = getOAuth2Client();

  const { tokens } = await oauth2Client.getToken(code);

  if (!tokens.access_token || !tokens.refresh_token) {
    throw new Error('Failed to get tokens from Google');
  }

  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
  };
}

/**
 * Get authenticated calendar client
 */
export async function getCalendarClient(shopId: string) {
  const row = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { id: true, googleCalendarRefreshToken: true },
  });

  // DEF-007: el token se guarda cifrado; Google necesita el valor real.
  const shop = row ? decryptShopSecrets(row) : null;

  if (!shop?.googleCalendarRefreshToken) {
    throw new Error('Google Calendar not connected for this shop');
  }

  const oauth2Client = getOAuth2Client();
  oauth2Client.setCredentials({
    refresh_token: shop.googleCalendarRefreshToken,
  });

  // Refresh access token if needed
  const { credentials } = await oauth2Client.refreshAccessToken();
  oauth2Client.setCredentials(credentials);

  const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

  return calendar;
}

/**
 * Push appointment to Google Calendar
 */
export async function pushAppointmentToCalendar(appointmentId: string) {
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      service: true,
      professional: true,
      shop: true,
    },
  });

  if (!appointment) {
    throw new Error('Appointment not found');
  }

  const shop = appointment.shop;

  if (!shop.googleCalendarSyncEnabled || !shop.googleCalendarRefreshToken) {
    return { skipped: true, reason: 'Calendar sync not enabled' };
  }

  // Check sync direction
  if (shop.googleCalendarSyncDirection === 'PULL') {
    return { skipped: true, reason: 'Sync direction is PULL only' };
  }

  const calendar = await getCalendarClient(shop.id);

  const calendarId = shop.googleCalendarId || 'primary';

  const event = {
    summary: `${appointment.service.name} - ${appointment.clientName}`,
    description: `Cita para ${appointment.service.name}
Cliente: ${appointment.clientName}
Teléfono: ${appointment.clientWhatsApp}
${appointment.notes ? `Notas: ${appointment.notes}` : ''}`,
    start: {
      dateTime: appointment.startTime.toISOString(),
      timeZone: shop.timezone,
    },
    end: {
      dateTime: appointment.endTime.toISOString(),
      timeZone: shop.timezone,
    },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 24 * 60 }, // 1 day before
        { method: 'popup', minutes: 60 }, // 1 hour before
      ],
    },
  };

  // If event already exists in Google Calendar, update it
  if (appointment.googleCalendarEventId) {
    const response = await calendar.events.update({
      calendarId,
      eventId: appointment.googleCalendarEventId,
      requestBody: event,
    });

    return {
      updated: true,
      eventId: response.data.id,
    };
  }

  // Create new event
  const response = await calendar.events.insert({
    calendarId,
    requestBody: event,
  });

  // Save Google Calendar event ID to appointment
  await prisma.appointment.update({
    where: { id: appointmentId },
    data: { googleCalendarEventId: response.data.id },
  });

  return {
    created: true,
    eventId: response.data.id,
  };
}

/**
 * Delete appointment from Google Calendar
 */
export async function deleteAppointmentFromCalendar(appointmentId: string) {
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: { shop: true },
  });

  if (!appointment) {
    throw new Error('Appointment not found');
  }

  if (!appointment.googleCalendarEventId) {
    return { skipped: true, reason: 'No Google Calendar event linked' };
  }

  const shop = appointment.shop;

  if (!shop.googleCalendarSyncEnabled || !shop.googleCalendarRefreshToken) {
    return { skipped: true, reason: 'Calendar sync not enabled' };
  }

  const calendar = await getCalendarClient(shop.id);
  const calendarId = shop.googleCalendarId || 'primary';

  await calendar.events.delete({
    calendarId,
    eventId: appointment.googleCalendarEventId,
  });

  return { deleted: true };
}

/** Eventos entre dos fechas, con las repeticiones ya desplegadas. */
async function listEvents(calendar: Awaited<ReturnType<typeof getCalendarClient>>, calendarId: string, from: Date, to: Date): Promise<GoogleEvent[]> {
  const events: GoogleEvent[] = [];
  let pageToken: string | undefined;
  do {
    const { data } = await calendar.events.list({
      calendarId,
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      singleEvents: true,
      maxResults: 2500,
      pageToken,
      // Sin título ni descripción: no hacen falta y pueden llevar datos de pacientes.
      fields: 'nextPageToken,items(id,status,transparency,start,end,attendees(self,responseStatus))',
    });
    events.push(...((data.items ?? []) as GoogleEvent[]));
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken);
  return events;
}

export type GoogleSyncResult =
  | { ok: true; skipped: true }
  | { ok: true; skipped: false; busy: number; pushed: number }
  | { ok: false; error: 'reconnect' | 'unavailable' };

/**
 * Sincroniza una clínica en las direcciones que tenga elegidas.
 *
 *  - Google → IAEVA: los eventos ocupados bloquean la agenda (`google-busy.ts`).
 *  - IAEVA → Google: sube las citas futuras que no llegaron. Las que crea el asistente por
 *    WhatsApp no se enviaban por ningún otro camino.
 */
export async function syncGoogleCalendar(shopId: string, now: Date = new Date()): Promise<GoogleSyncResult> {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: {
      id: true, timezone: true, googleCalendarSyncEnabled: true, googleCalendarRefreshToken: true,
      googleCalendarId: true, googleCalendarSyncDirection: true, googleCalendarProfessionalId: true,
    },
  });
  if (!shop?.googleCalendarSyncEnabled || !shop.googleCalendarRefreshToken) return { ok: true, skipped: true };

  try {
    let busy = 0;
    let pushed = 0;
    if (shop.googleCalendarSyncDirection !== 'PUSH') {
      const calendar = await getCalendarClient(shopId);
      const events = await listEvents(
        calendar, shop.googleCalendarId || 'primary', now, new Date(now.getTime() + GOOGLE_BUSY_HORIZON_DAYS * 86_400_000),
      );
      const r = await reconcileGoogleBusy(prisma, shop, events, now);
      busy = r.busy;
      if (shop.googleCalendarSyncDirection !== 'PULL') {
        for (const id of r.cancelledAppointmentIds) {
          await deleteAppointmentFromCalendar(id).catch(() => console.error('[google-calendar] No se pudo borrar un evento cancelado'));
        }
      }
    }
    if (shop.googleCalendarSyncDirection !== 'PULL') {
      const pending = await prisma.appointment.findMany({
        where: {
          shopId, googleCalendarEventId: null, status: { in: ['SCHEDULED', 'CONFIRMED'] }, startTime: { gt: now },
          // Las recién creadas las está subiendo su propia petición: esperar evita duplicarlas.
          createdAt: { lt: new Date(now.getTime() - 2 * 60_000) },
        },
        select: { id: true }, orderBy: { startTime: 'asc' }, take: 20,
      });
      for (const a of pending) {
        await pushAppointmentToCalendar(a.id);
        pushed++;
      }
    }
    await prisma.shop.update({ where: { id: shopId }, data: { googleCalendarSyncedAt: now, googleCalendarSyncError: null } });
    return { ok: true, skipped: false, busy, pushed };
  } catch (err) {
    // `invalid_grant`: retiraron el permiso en Google. Solo lo arregla volver a conectar.
    const error = /invalid_grant|not connected/i.test(err instanceof Error ? err.message : String(err)) ? 'reconnect' : 'unavailable';
    console.error(`[google-calendar] Sincronización fallida (${error})`);
    await prisma.shop.update({ where: { id: shopId }, data: { googleCalendarSyncError: error } });
    return { ok: false, error };
  }
}

/** Todas las clínicas conectadas, la que lleva más tiempo sin leerse primero. */
export async function runGoogleCalendarCycle(now: Date = new Date(), budgetMs = 45_000) {
  const shops = await prisma.shop.findMany({
    where: { googleCalendarSyncEnabled: true, googleCalendarRefreshToken: { not: null } },
    select: { id: true },
    orderBy: { googleCalendarSyncedAt: { sort: 'asc', nulls: 'first' } },
  });
  const startedAt = Date.now();
  const result = { shops: shops.length, synced: 0, errors: 0, deferred: 0 };
  for (const [i, s] of shops.entries()) {
    if (Date.now() - startedAt > budgetMs) { result.deferred = shops.length - i; break; }
    const r = await syncGoogleCalendar(s.id, now);
    if (r.ok) result.synced++; else result.errors++;
  }
  return result;
}

/**
 * Get list of user's calendars
 */
export async function getCalendarList(shopId: string) {
  const calendar = await getCalendarClient(shopId);

  const response = await calendar.calendarList.list();

  return response.data.items || [];
}

/**
 * Sync all appointments to Google Calendar
 */
export async function syncAllAppointments(shopId: string) {
  const appointments = await prisma.appointment.findMany({
    where: {
      shopId,
      status: { in: ['SCHEDULED', 'CONFIRMED'] },
      startTime: { gte: new Date() },
    },
    include: {
      shop: true,
    },
  });

  const results = {
    success: 0,
    failed: 0,
    skipped: 0,
  };

  for (const appointment of appointments) {
    try {
      await pushAppointmentToCalendar(appointment.id);
      results.success++;
    } catch (error) {
      console.error(`Failed to sync appointment ${appointment.id}:`, error);
      results.failed++;
    }
  }

  return results;
}
