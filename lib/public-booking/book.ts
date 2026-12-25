/**
 * Reserva desde la página pública o el widget.
 *
 * Pasa por `createBooking`, la regla única de reservas: duración, horario, solapes y
 * bloqueos los decide el servidor. Aquí solo se añade lo propio de un formulario abierto
 * a cualquiera:
 *
 *   - El hueco tiene que estar entre los que la página ofrece (antelación mínima y
 *     horizonte incluidos). Sin esto, alguien podría reservar a 5 minutos vista o dentro
 *     de dos años saltándose la interfaz.
 *   - Con «cualquier profesional», se prueba por orden a los que están libres a esa hora.
 *   - Tope de citas futuras hechas desde la web por teléfono, para que nadie llene la
 *     agenda con un número ajeno.
 *
 * Después se confirma al paciente por WhatsApp con la plantilla aprobada, igual que una
 * cita creada desde la agenda, y se avisa a la clínica.
 */

import type { PrismaClient } from '@prisma/client';
import { createBooking } from '@/lib/booking/service';
import { recordConsent } from '@/lib/privacy/consent';
import { clinicSummary, parseClinicDetails, type ClinicDetails } from '@/lib/leads/demo-lead';
import { saveDemoLead } from '@/lib/leads/store';
import { normalizePhone, phoneCountry, phoneExample, phoneLookupVariants } from '@/lib/phone';
import { zonedTimeToInstant, toZonedIso } from '@/lib/time/zoned';
import { loadRangeAvailability } from './availability';
import type { PublicShop } from './shop';
import { isGuidedDemo, safeTimeZone } from './online';

/** Texto exacto de la casilla de revisión, versionado: el permiso queda ligado a lo que se mostró. */
export const RECALL_NOTICE_VERSION = 'booking-recall-2026-12';

/** Citas futuras desde la web que puede tener a la vez un mismo teléfono en una clínica. */
export const MAX_UPCOMING_WEB_BOOKINGS = 3;

export interface BookRequest {
  serviceId: string;
  /** `null` = el primero libre. */
  professionalId: string | null;
  date: string;
  time: string;
  name: string;
  phone: string;
  notes?: string;
  /** Quiere que le avisen por WhatsApp si se libera un horario antes (cola de adelanto). */
  advanceOptIn?: boolean;
  /** Permiso para avisarle cuando le toque la próxima revisión (marketing, WhatsApp). */
  recallOptIn?: boolean;
  idempotencyKey?: string;
  /** Zona horaria del navegador. Solo se usa en la demo guiada, que es por videollamada. */
  visitorTimeZone?: string | null;
  /** Datos de la clínica. Obligatorios en la demo guiada; en una clínica no existen. */
  clinic?: ClinicDetails;
}

export type BookOutcome =
  | {
      ok: true;
      appointmentId: string;
      start: string;
      end: string;
      serviceName: string;
      professionalName: string;
      durationMinutes: number;
      priceMinor: number;
      phone: string;
      name: string;
    }
  | { ok: false; status: number; code: string; message: string; field?: string };

export type BookFailure = Extract<BookOutcome, { ok: false }>;

const fail = (status: number, code: string, message: string, field?: string): BookFailure =>
  ({ ok: false, status, code, message, field });

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && t.length <= max ? t : null;
}

/** Valida el cuerpo. Devuelve el pedido limpio o el primer error, con su campo. */
export function parseBookRequest(body: unknown, opts: { demo?: boolean } = {}): BookRequest | BookFailure {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'invalid_body', 'Petición no válida.');
  const b = body as Record<string, unknown>;

  const serviceId = str(b.serviceId, 64);
  if (!serviceId) return fail(422, 'validation_error', 'Elige un servicio.', 'serviceId');
  const professionalId = b.professionalId === null || b.professionalId === undefined || b.professionalId === ''
    ? null
    : str(b.professionalId, 64);
  if (b.professionalId && !professionalId) return fail(422, 'validation_error', 'Profesional no válido.', 'professionalId');

  const date = str(b.date, 10);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    return fail(422, 'validation_error', 'Elige un día.', 'date');
  }
  const time = str(b.time, 5);
  if (!time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return fail(422, 'validation_error', 'Elige una hora.', 'time');

  const name = str(b.name, 120);
  if (!name || name.length < 2) return fail(422, 'validation_error', 'Escribe tu nombre y apellido.', 'name');
  const phone = str(b.phone, 40);
  if (!phone) return fail(422, 'validation_error', 'Escribe tu número de WhatsApp.', 'phone');

  let clinic: ClinicDetails | undefined;
  if (opts.demo) {
    // La agenda de las demos es la de España: un número sin prefijo se lee como español.
    const details = parseClinicDetails(b, phoneCountry(phone, 'ES'));
    if ('field' in details) return fail(422, 'validation_error', details.message, details.field);
    clinic = details;
  }

  const notes = b.notes === undefined || b.notes === null || b.notes === '' ? undefined : str(b.notes, 1000) ?? undefined;
  const idempotencyKey = str(b.idempotencyKey, 100) ?? undefined;

  const advanceOptIn = b.advanceOptIn === true;
  const recallOptIn = b.recallOptIn === true;

  return { serviceId, professionalId, date, time, name, phone, notes, advanceOptIn, recallOptIn, idempotencyKey, visitorTimeZone: safeTimeZone(b.visitorTimeZone), ...(clinic ? { clinic } : {}) };
}

export async function bookPublicAppointment(db: PrismaClient, shop: PublicShop, req: BookRequest, now = new Date()): Promise<BookOutcome> {
  const service = shop.services.find((s) => s.id === req.serviceId);
  if (!service) return fail(404, 'service_not_found', 'Ese servicio ya no se puede reservar online.', 'serviceId');
  if (req.professionalId && !shop.professionals.some((p) => p.id === req.professionalId)) {
    return fail(404, 'professional_not_found', 'Ese profesional ya no está disponible.', 'professionalId');
  }

  const phone = normalizePhone(req.phone, shop.country);
  if (!phone) {
    return fail(422, 'invalid_phone', `Ese número no parece válido. Ejemplo: ${phoneExample(shop.country)}, o con prefijo internacional (+34…).`, 'phone');
  }

  // Si ya es paciente con un formato antiguo, se usa su ficha.
  const existing = await db.client.findFirst({
    where: { shopId: shop.id, phoneNumber: { in: phoneLookupVariants(phone, req.phone) } },
    select: { phoneNumber: true },
  });
  const clientPhone = existing?.phoneNumber ?? phone;

  // Reenviar el mismo formulario (doble clic, red lenta) devuelve la misma cita.
  const idempotencyKey = req.idempotencyKey ? `web:${req.idempotencyKey}` : undefined;
  if (idempotencyKey) {
    const prior = await db.appointment.findFirst({
      where: { shopId: shop.id, idempotencyKey },
      include: { service: { select: { name: true, duration: true, priceMinor: true } }, professional: { select: { name: true } } },
    });
    if (prior) {
      return {
        ok: true, appointmentId: prior.id,
        start: toZonedIso(prior.startTime, shop.timeZone), end: toZonedIso(prior.endTime, shop.timeZone),
        serviceName: prior.service.name, professionalName: prior.professional.name,
        durationMinutes: prior.service.duration, priceMinor: prior.service.priceMinor,
        phone: clientPhone, name: prior.clientName,
      };
    }
  }

  const upcoming = await db.appointment.count({
    where: {
      shopId: shop.id,
      clientWhatsApp: clientPhone,
      source: 'web',
      startTime: { gt: now },
      status: { in: ['SCHEDULED', 'CONFIRMED'] },
    },
  });
  if (upcoming >= MAX_UPCOMING_WEB_BOOKINGS) {
    return fail(429, 'too_many_bookings', 'Ya tienes varias citas pendientes con esta clínica. Escríbeles por WhatsApp para reservar otra.', 'phone');
  }

  // El hueco tiene que ser uno de los que se ofrecen ahora mismo.
  const day = await loadRangeAvailability(db, {
    shopId: shop.id,
    timeZone: shop.timeZone,
    serviceId: service.id,
    professionalIds: req.professionalId ? [req.professionalId] : shop.professionals.map((p) => p.id),
    from: req.date,
    days: 1,
    now,
    minNoticeMinutes: shop.minNoticeMinutes,
    horizonDays: shop.horizonDays,
  });
  const option = (day[req.date] ?? []).find((o) => o.time === req.time);
  if (!option) return fail(409, 'slot_unavailable', 'Esa hora se acaba de ocupar. Elige otra.', 'time');

  const [h, m] = req.time.split(':').map(Number);
  const startTime = zonedTimeToInstant(req.date, h * 60 + m, shop.timeZone);

  for (const professionalId of option.professionalIds) {
    const result = await createBooking(db, { shopId: shop.id }, {
      professionalId,
      serviceId: service.id,
      clientName: req.name,
      clientPhone,
      startTime,
      notes: [
        'Reserva online.',
        isGuidedDemo(shop.slug) && req.visitorTimeZone ? `Zona horaria: ${req.visitorTimeZone}.` : '',
        req.clinic ? clinicSummary(req.clinic) : '',
        req.notes ?? '',
      ].filter(Boolean).join(' '),
      source: 'web',
      idempotencyKey,
      advanceOptIn: req.advanceOptIn === true,
    });
    if (result.ok) {
      if (req.clinic) {
        // La cita ya existe y lleva estos datos en las notas: un fallo aquí no la tumba.
        await saveDemoLead(db, {
          phone: clientPhone, contactName: req.name, details: req.clinic, message: req.notes, source: 'web',
          booking: { appointmentId: result.appointmentId, startsAt: result.startsAt },
        }).catch((e) => console.error('[leads] datos de la demo no guardados', e));
      }
      const pro = shop.professionals.find((p) => p.id === professionalId)!;
      // Permiso de revisión periódica: solo si el servicio la tiene y la persona marcó la casilla.
      if (req.recallOptIn && service.recallDays) {
        const appt = await db.appointment.findUnique({ where: { id: result.appointmentId }, select: { clientId: true } });
        if (appt?.clientId) {
          await recordConsent(db, { shopId: shop.id }, {
            clientId: appt.clientId, purpose: 'marketing', channel: 'whatsapp', granted: true,
            noticeVersion: RECALL_NOTICE_VERSION, source: 'booking_page',
          }).catch(() => null);
        }
      }
      return {
        ok: true,
        appointmentId: result.appointmentId,
        start: toZonedIso(result.startsAt, shop.timeZone),
        // El fin que ve el paciente es el de la atención, sin el buffer interno.
        end: toZonedIso(new Date(result.startsAt.getTime() + service.durationMinutes * 60_000), shop.timeZone),
        serviceName: service.name,
        professionalName: pro.name,
        durationMinutes: service.durationMinutes,
        priceMinor: service.priceMinor,
        phone: clientPhone,
        name: req.name,
      };
    }
    if (result.code !== 'SLOT_TAKEN' && result.code !== 'OUTSIDE_BUSINESS_HOURS') {
      return fail(422, 'booking_rejected', 'No se pudo reservar esa hora. Elige otra.', 'time');
    }
  }
  return fail(409, 'slot_unavailable', 'Esa hora se acaba de ocupar. Elige otra.', 'time');
}
