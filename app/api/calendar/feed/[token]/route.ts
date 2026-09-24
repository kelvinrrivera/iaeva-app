/**
 * GET /api/calendar/feed/[token]
 *
 * Public ICS calendar feed — no authentication required.
 * Calendar apps (Apple, Android, Outlook) subscribe to this URL
 * and periodically fetch the latest appointments.
 *
 * Security: Protected by a unique token per shop.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { buildIcsEventFields } from '@/lib/integrations/ics-content';

function formatICSDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function escapeICS(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function mapStatus(status: string): string {
  switch (status) {
    case 'CONFIRMED':
    case 'SCHEDULED':
      return 'CONFIRMED';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'COMPLETED':
      return 'CONFIRMED';
    default:
      return 'TENTATIVE';
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  if (!token || token.length < 16) {
    return new NextResponse('Not Found', { status: 404 });
  }

  const shop = await prisma.shop.findUnique({
    where: { icsToken: token },
    select: { id: true, name: true, timezone: true },
  });

  if (!shop) {
    return new NextResponse('Not Found', { status: 404 });
  }

  // Fetch appointments: last 30 days + all future, excluding cancelled/no-show
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const appointments = await prisma.appointment.findMany({
    where: {
      shopId: shop.id,
      startTime: { gte: thirtyDaysAgo },
      status: { in: ['SCHEDULED', 'CONFIRMED', 'COMPLETED', 'IN_PROGRESS'] },
    },
    include: {
      service: { select: { name: true } },
      professional: { select: { name: true } },
    },
    orderBy: { startTime: 'asc' },
    take: 500,
  });

  // Build ICS content
  const events = appointments.map(apt => {
    // DEF-016: mínimo dato por defecto.
    //
    // Antes el evento llevaba «Limpieza dental - María González» en SUMMARY y el nombre
    // del paciente en DESCRIPTION. Una URL ICS se pega en Google/Apple/Outlook y desde ahí
    // el contenido queda replicado en la cuenta personal de quien la añadió, sincronizado
    // a su teléfono y visible en notificaciones de pantalla bloqueada. El enlace se
    // reenvía con facilidad y el token no caduca.
    const { summary, description } = buildIcsEventFields({
      clientName: apt.clientName,
      serviceName: apt.service?.name,
      professionalName: apt.professional?.name,
      locationName: null,
    });

    return [
      'BEGIN:VEVENT',
      `UID:${apt.id}@iaeva.com`,
      `DTSTAMP:${formatICSDate(new Date())}`,
      `DTSTART:${formatICSDate(apt.startTime)}`,
      `DTEND:${formatICSDate(apt.endTime)}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${description}`,
      `STATUS:${mapStatus(apt.status)}`,
      'END:VEVENT',
    ].join('\r\n');
  });

  const calendarName = escapeICS(`${shop.name} - Citas`);
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//IAEVA//Calendar//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${calendarName}`,
    `X-WR-TIMEZONE:${shop.timezone || 'America/Santo_Domingo'}`,
    ...events,
    'END:VCALENDAR',
  ].join('\r\n');

  return new NextResponse(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${shop.name.replace(/[^a-zA-Z0-9]/g, '_')}_citas.ics"`,
      // `private`: el feed es específico de una clínica; no debe quedar en cachés compartidas.
      'Cache-Control': 'private, no-cache, no-store, must-revalidate',
    },
  });
}
