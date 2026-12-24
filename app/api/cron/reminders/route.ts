/**
 * Cron Job Endpoint for Multi-cycle Appointment Reminders
 *
 * Runs every 30 minutes. Sends reminders for each active cycle (24h, 6h, 2h, 1h)
 * respecting each shop's ReminderConfig preferences.
 *
 * GET /api/cron/reminders
 *
 * Schedule (Vercel Cron or similar):
 * - Every 30 min: GET /api/cron/reminders
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/db';
import { sendWhatsAppMessage, sendTemplateByPurpose, sanitizeUserText } from '@/lib/whatsapp/sender';
import { isWithinQuietHours, type MessageCategory } from '@/lib/whatsapp/quiet-hours';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { uses24hClock } from '@/lib/localization/datetime';
import { isGuidedDemo, withZone } from '@/lib/public-booking/online';
import { loadRisks, type Risk } from '@/lib/noshow/risk';
import { sendConfirmationRequest } from '@/lib/noshow/confirm';

function verifyCronSecret(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[Cron] CRON_SECRET environment variable is not set');
    return false;
  }
  const authHeader = request.headers.get('authorization');
  if (!authHeader) return false;
  const expected = `Bearer ${cronSecret}`;
  if (authHeader.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected));
}

/**
 * Reminder cycle configuration
 */
const REMINDER_CYCLES = [
  {
    key: 'remind24h' as const,
    field: 'reminder24hSentAt' as const,
    purpose: 'appointment_reminder_24h',
    hoursAhead: 24,
    windowMinutes: 30, // ±30 min window
    category: 'regular' as MessageCategory,
    buildMessage: (clientName: string, time: string, professional: string, shopName: string) =>
      `Hola, ${clientName}. Te recordamos desde ${shopName} que mañana tienes cita a las ${time} con ${professional}. Si no puedes venir, respóndenos por aquí y te ayudamos a cambiarla.`,
  },
  {
    key: 'remind6h' as const,
    field: 'reminder6hSentAt' as const,
    purpose: 'appointment_reminder_6h',
    hoursAhead: 6,
    windowMinutes: 30,
    category: 'regular' as MessageCategory,
    buildMessage: (clientName: string, time: string, professional: string, shopName: string) =>
      `Hola, ${clientName}. Hoy tienes cita en ${shopName} a las ${time} con ${professional}. Te esperamos.`,
  },
  {
    key: 'remind2h' as const,
    field: 'reminder2hSentAt' as const,
    purpose: 'appointment_reminder_2h',
    hoursAhead: 2,
    windowMinutes: 20,
    category: 'urgent' as MessageCategory,
    buildMessage: (clientName: string, time: string, _professional: string, shopName: string) =>
      `Hola, ${clientName}. Te esperamos hoy a las ${time} en ${shopName}. Si se te complica, avísanos por aquí.`,
  },
  {
    key: 'remind1h' as const,
    field: 'reminder1hSentAt' as const,
    purpose: 'appointment_reminder_1h',
    hoursAhead: 1,
    windowMinutes: 15,
    category: 'urgent' as MessageCategory,
    buildMessage: (clientName: string, time: string, _professional: string, shopName: string) =>
      `Hola, ${clientName}. Tu cita en ${shopName} empieza en aproximadamente una hora, a las ${time}. Te esperamos.`,
  },
] as const;


export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const runId = await startCronRun('reminders');
  const now = new Date();
  const results: Record<string, { sent: number; errors: number; deferred: number }> = {};
  let totalSent = 0;
  let totalErrors = 0;
  let totalDeferred = 0;

  for (const cycle of REMINDER_CYCLES) {
    const sent = { count: 0, errors: 0 };

    // Window: appointments starting between (now + hoursAhead - window) and (now + hoursAhead + window)
    const windowStart = new Date(now.getTime() + cycle.hoursAhead * 60 * 60 * 1000 - cycle.windowMinutes * 60 * 1000);
    const windowEnd = new Date(now.getTime() + cycle.hoursAhead * 60 * 60 * 1000 + cycle.windowMinutes * 60 * 1000);

    // Find appointments in this window that haven't received this reminder yet
    const appointments = await prisma.appointment.findMany({
      where: {
        startTime: { gte: windowStart, lte: windowEnd },
        status: { in: ['SCHEDULED', 'CONFIRMED'] },
        [cycle.field]: null, // Not sent yet
        shop: {
          whatsappEnabled: true,
          reminderConfig: {
            [cycle.key]: true,
          },
        },
      },
      include: {
        shop: {
          select: {
            name: true,
            whatsappEnabled: true,
            whatsappPhoneNumber: true,
            timezone: true,
            country: true,
            bookingSlug: true,
            reminderConfig: true,
          },
        },
        professional: { select: { name: true } },
        service: { select: { name: true } },
      },
    });

    // Filter eligible appointments + quiet hours check.
    // Citas en quiet hours NO se marcan como enviadas — el siguiente run las re-intenta.
    let deferred = 0;
    const eligible = appointments.filter((a) => {
      if (!a.shop.whatsappEnabled || !a.shop.whatsappPhoneNumber || !a.clientWhatsApp) return false;
      const quiet = isWithinQuietHours(
        now,
        a.shop.reminderConfig,
        a.shop.timezone || 'America/Santo_Domingo',
        cycle.category,
      );
      if (quiet.quiet) {
        deferred++;
        return false;
      }
      return true;
    });

    // Riesgo de ausencia (solo en el de 24 h): a las citas con riesgo medio o alto se les
    // pide confirmar en lugar del recordatorio normal. Un fallo aquí deja el recordatorio.
    const risks = new Map<string, Risk>();
    if (cycle.key === 'remind24h') {
      const byShop = new Map<string, typeof eligible>();
      for (const a of eligible) byShop.set(a.shopId, [...(byShop.get(a.shopId) ?? []), a]);
      for (const [shopId, list] of byShop) {
        const r = await loadRisks(prisma as never, shopId, list.filter((a) => !a.patientConfirmedAt), now).catch(() => new Map<string, Risk>());
        r.forEach((v, k) => risks.set(k, v));
      }
    }

    // Send in batches of 5 concurrent requests — avoids hammering Meta/Twilio
    // and keeps the cron within serverless time limits even with hundreds of reminders.
    const CONCURRENCY = 5;
    for (let i = 0; i < eligible.length; i += CONCURRENCY) {
      const chunk = eligible.slice(i, i + CONCURRENCY);
      const outcomes = await Promise.allSettled(
        chunk.map(async (appt) => {
          const shopTz = appt.shop.timezone || 'America/Santo_Domingo';
          // Formato de la clínica: 12 h en RD, México o Colombia; 24 h en España, Argentina
          // o Chile. Antes salía siempre «2:30 PM».
          const country = appt.shop.country ?? 'DO';
          const demo = isGuidedDemo(appt.shop.bookingSlug);
          const clock = new Intl.DateTimeFormat(`es-${country}`, {
            hour: 'numeric',
            minute: '2-digit',
            hour12: !uses24hClock(country),
            timeZone: shopTz,
          }).format(appt.startTime);
          // La demo guiada es por videollamada con gente de otros países: hora con su zona.
          const timeStr = demo ? withZone(clock, shopTz) : clock;

          const risk = risks.get(appt.id);
          if (!demo && risk && risk.level !== 'low') {
            const asked = await sendConfirmationRequest(prisma as never, {
              shopId: appt.shopId,
              shopName: appt.shop.name,
              clock: { timeZone: shopTz, country },
              appointment: {
                id: appt.id, clientName: appt.clientName, clientWhatsApp: appt.clientWhatsApp!,
                serviceName: appt.service?.name ?? 'tu cita', startTime: appt.startTime,
              },
              now,
            });
            if (asked) return appt.id;
          }

          const clientName = sanitizeUserText(appt.clientName, 80);
          const professional = sanitizeUserText(appt.professional?.name, 80) || 'tu profesional';
          const shopName = sanitizeUserText(appt.shop.name, 120);
          const serviceName = sanitizeUserText(appt.service?.name, 80) || 'tu cita';
          const fallbackText = cycle.buildMessage(clientName, timeStr, professional, shopName);

          // Build variables ordered to match each template's body params
          let variables: Record<string, string>;
          switch (cycle.purpose) {
            case 'appointment_reminder_24h':
            case 'appointment_reminder_6h':
              variables = { '1': clientName, '2': serviceName, '3': timeStr };
              break;
            case 'appointment_reminder_2h':
              variables = { '1': clientName, '2': timeStr };
              break;
            case 'appointment_reminder_1h':
              variables = { '1': clientName };
              break;
            default:
              variables = { '1': clientName, '2': serviceName, '3': timeStr };
          }

          await sendTemplateByPurpose({
            shopId: appt.shopId,
            to: appt.clientWhatsApp!,
            purpose: cycle.purpose,
            variables,
            fallbackText,
          });

          return appt.id;
        })
      );

      // Collect IDs of successful sends for a single batched DB update
      const successIds: string[] = [];
      outcomes.forEach((o, idx) => {
        if (o.status === 'fulfilled') {
          successIds.push(o.value);
          sent.count++;
          totalSent++;
        } else {
          console.error(
            `Reminder ${cycle.key} failed for appt ${chunk[idx].id}:`,
            (o.reason as any)?.message || o.reason
          );
          sent.errors++;
          totalErrors++;
        }
      });

      if (successIds.length > 0) {
        await prisma.appointment.updateMany({
          where: { id: { in: successIds } },
          data: { [cycle.field]: now },
        });
      }
    }

    results[cycle.key] = { sent: sent.count, errors: sent.errors, deferred };
    totalDeferred += deferred;
  }

  await finishCronRun(runId, {
    status: totalErrors === 0 ? 'success' : 'partial',
    itemsSent: totalSent,
    itemsErrors: totalErrors,
    itemsDeferred: totalDeferred,
    details: results,
  });

  // T17/MSG-05: el código HTTP debe reflejar el resultado real.
  //
  // Antes se devolvía siempre 200 con `success: true`, aunque `totalErrors` fuera mayor
  // que cero. Combinado con el `|| echo` de los workflows, un ciclo en el que fallaran
  // TODOS los recordatorios se registraba como ejecución correcta. Ahora el cron usa
  // `curl -f`, así que un 5xx sí hace fallar el job y el error es visible.
  //
  // `success` refleja ahora si hubo errores, no si el endpoint llegó al final.
  const hasErrors = totalErrors > 0;

  return NextResponse.json(
    {
      success: !hasErrors,
      timestamp: now.toISOString(),
      totalSent,
      totalErrors,
      totalDeferred,
      cycles: results,
    },
    // 207 (Multi-Status): parte del trabajo se completó y parte falló. Distingue el
    // fallo parcial de una caída total, que produciría un 500 desde el catch.
    { status: hasErrors ? 207 : 200 },
  );
}

// Also support POST for flexibility
export async function POST(request: NextRequest) {
  return GET(request);
}
