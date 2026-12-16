import { db } from '@/lib/database';
import { sendTemplateByPurpose } from './sender';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

async function getOwnerPhone(shopId: string): Promise<string | null> {
    const shop = await db.shop.findUnique({
        where: { id: shopId },
        select: { ownerNotificationPhone: true },
    });
    return shop?.ownerNotificationPhone ?? null;
}

/**
 * Fecha y hora en la zona de la clínica. Con `date-fns` salían en la del servidor (UTC en
 * producción): una cita de las 15:00 en Santo Domingo se avisaba como «7:00 PM».
 */
async function shopClock(shopId: string): Promise<{ timeZone: string; locale: string }> {
    const shop = await db.shop.findUnique({ where: { id: shopId }, select: { timezone: true, country: true } });
    return { timeZone: shop?.timezone || 'America/Santo_Domingo', locale: `es-${shop?.country || 'DO'}` };
}

function fmt(date: Date, clock: { timeZone: string; locale: string }, opts: Intl.DateTimeFormatOptions): string {
    try {
        return new Intl.DateTimeFormat(clock.locale, { timeZone: clock.timeZone, ...opts }).format(date);
    } catch {
        return new Intl.DateTimeFormat('es', { timeZone: clock.timeZone, ...opts }).format(date);
    }
}

async function alreadySentToday(shopId: string, type: string): Promise<boolean> {
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const count = await db.ownerNotificationLog.count({
        where: { shopId, type, sentAt: { gte: midnight } },
    });
    return count > 0;
}

async function alreadySentLastHour(shopId: string, type: string, refId?: string): Promise<boolean> {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const count = await db.ownerNotificationLog.count({
        where: { shopId, type, refId: refId ?? null, sentAt: { gte: oneHourAgo } },
    });
    return count > 0;
}

async function logSent(shopId: string, type: string, refId?: string): Promise<void> {
    await db.ownerNotificationLog.create({
        data: { shopId, type, refId: refId ?? null },
    });
}

// ---------------------------------------------------------------------------
// Exported notification functions
// ---------------------------------------------------------------------------

export async function notifyOwnerNewBooking(params: {
    shopId: string;
    appointmentId: string;
    clientName: string;
    serviceName: string;
    date: Date;
    professionalName: string;
}): Promise<void> {
    const { shopId, appointmentId, clientName, serviceName, date, professionalName } = params;

    const phone = await getOwnerPhone(shopId);
    if (!phone) return;

    if (await alreadySentLastHour(shopId, 'new_booking', appointmentId)) return;

    const clock = await shopClock(shopId);
    const fechaStr = fmt(date, clock, { weekday: 'long', day: 'numeric', month: 'long' });
    const horaStr = fmt(date, clock, { hour: 'numeric', minute: '2-digit' });

    await sendTemplateByPurpose({
        shopId,
        to: phone,
        purpose: 'owner_new_booking',
        variables: {
            '1': clientName,
            '2': serviceName,
            '3': fechaStr,
            '4': horaStr,
            '5': professionalName,
        },
        fallbackText: `Nueva reserva: ${clientName} — ${serviceName} el ${fechaStr} a las ${horaStr} con ${professionalName}.`,
    });

    await logSent(shopId, 'new_booking', appointmentId);
}

export async function notifyOwnerCancellation(params: {
    shopId: string;
    appointmentId: string;
    clientName: string;
    serviceName: string;
    date: Date;
}): Promise<void> {
    const { shopId, appointmentId, clientName, serviceName, date } = params;

    const phone = await getOwnerPhone(shopId);
    if (!phone) return;

    if (await alreadySentLastHour(shopId, 'cancellation', appointmentId)) return;

    const clock = await shopClock(shopId);
    const fechaHoraStr = `${fmt(date, clock, { day: 'numeric', month: 'short' })} a las ${fmt(date, clock, { hour: 'numeric', minute: '2-digit' })}`;

    await sendTemplateByPurpose({
        shopId,
        to: phone,
        purpose: 'owner_cancellation',
        variables: {
            '1': clientName,
            '2': fechaHoraStr,
            '3': serviceName,
        },
        fallbackText: `Cancelación: ${clientName} canceló su cita del ${fechaHoraStr} (${serviceName}). Ese horario ya está libre en la agenda.`,
    });

    await logSent(shopId, 'cancellation', appointmentId);
}

export async function notifyOwnerSentimentEscalation(params: {
    shopId: string;
    clientPhone: string;
}): Promise<void> {
    const { shopId, clientPhone } = params;

    const phone = await getOwnerPhone(shopId);
    if (!phone) return;

    if (await alreadySentLastHour(shopId, 'sentiment_escalation', clientPhone)) return;

    await sendTemplateByPurpose({
        shopId,
        to: phone,
        purpose: 'owner_sentiment_alert',
        variables: { '1': clientPhone },
        fallbackText: `Aviso: una persona (${clientPhone}) parece molesta en WhatsApp. Revisa la conversación en IAEVA y respóndele directamente.`,
    });

    await logSent(shopId, 'sentiment_escalation', clientPhone);
}

export async function sendOwnerMorningDigest(params: {
    shopId: string;
    totalAppointments: number;
    firstAppointment: string;
    lastAppointment: string;
}): Promise<void> {
    const { shopId, totalAppointments, firstAppointment, lastAppointment } = params;

    const phone = await getOwnerPhone(shopId);
    if (!phone) return;

    if (await alreadySentToday(shopId, 'morning_digest')) return;

    await sendTemplateByPurpose({
        shopId,
        to: phone,
        purpose: 'owner_morning_digest',
        variables: {
            '1': String(totalAppointments),
            '2': firstAppointment,
            '3': lastAppointment,
        },
        fallbackText: `Buenos días. Hoy hay ${totalAppointments} citas. La primera es a las ${firstAppointment} y la última a las ${lastAppointment}.`,
    });

    await logSent(shopId, 'morning_digest');
}

export async function sendOwnerEveningDigest(params: {
    shopId: string;
    completed: number;
    total: number;
    noShows: number;
    newClients: number;
    revenue: string;
}): Promise<void> {
    const { shopId, completed, total, noShows, newClients, revenue } = params;

    const phone = await getOwnerPhone(shopId);
    if (!phone) return;

    if (await alreadySentToday(shopId, 'evening_digest')) return;

    await sendTemplateByPurpose({
        shopId,
        to: phone,
        purpose: 'owner_evening_digest',
        variables: {
            '1': String(completed),
            '2': String(total),
            '3': String(noShows),
            '4': String(newClients),
            '5': revenue,
        },
        fallbackText: `Cierre del día: ${completed} de ${total} citas atendidas, ${noShows} ausencias sin aviso, ${newClients} personas nuevas. Cobrado hoy: ${revenue}.`,
    });

    await logSent(shopId, 'evening_digest');
}

/**
 * Resumen semanal de valor (los lunes): lo que IAEVA agendó y recuperó la semana pasada.
 * Es lo que el dueño recuerda cuando decide si sigue pagando.
 */
export async function sendOwnerWeeklyValue(params: {
    shopId: string;
    bookings: number;
    value: string;
    afterHours: number;
    refilled: number;
}): Promise<void> {
    const { shopId, bookings, value, afterHours, refilled } = params;
    const phone = await getOwnerPhone(shopId);
    if (!phone) return;
    // Una vez por semana: el registro de los últimos seis días basta para no repetirlo.
    const sixDaysAgo = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000);
    const sent = await db.ownerNotificationLog.count({ where: { shopId, type: 'weekly_value', sentAt: { gte: sixDaysAgo } } });
    if (sent > 0) return;

    await sendTemplateByPurpose({
        shopId,
        to: phone,
        purpose: 'owner_weekly_value',
        variables: { '1': String(bookings), '2': value, '3': String(afterHours), '4': String(refilled) },
        fallbackText: `Tu semana con IAEVA: ${bookings} citas agendadas por valor de ${value}, ${afterHours} de ellas fuera de tu horario, y ${refilled} horarios cancelados que se volvieron a ocupar. Tienes el detalle en IAEVA.`,
    });
    await logSent(shopId, 'weekly_value');
}
