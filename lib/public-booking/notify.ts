/**
 * Avisos tras una reserva online: confirmación al paciente por WhatsApp, aviso a la
 * clínica y sincronización con su calendario.
 *
 * La confirmación usa la plantilla aprobada `appointment_confirmed`, la misma que una
 * cita creada desde la agenda: quien reserva en la web no ha escrito antes a la clínica,
 * así que no hay ventana de 24 horas abierta y el texto libre se rechazaría.
 */

import type { PrismaClient } from '@prisma/client';
import { sendTemplateByPurpose, sanitizeUserText } from '@/lib/whatsapp/sender';
import { notifyOwnerNewBooking } from '@/lib/whatsapp/owner-notifier';
import { pushAppointmentToCalendar } from '@/lib/integrations/google-calendar';
import type { PublicShop } from './shop';
import { isGuidedDemo, withZone } from './online';

interface Booked {
  appointmentId: string;
  start: string;
  serviceName: string;
  professionalName: string;
  phone: string;
  name: string;
  visitorTimeZone?: string | null;
  /** Clínica de quien reserva una demo. */
  clinicName?: string;
}

export function confirmationParts(shop: Pick<PublicShop, 'locale' | 'timeZone' | 'hour12'>, startIso: string) {
  const at = new Date(startIso);
  const fecha = new Intl.DateTimeFormat(shop.locale, { timeZone: shop.timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(at);
  const hora = new Intl.DateTimeFormat(shop.locale, { timeZone: shop.timeZone, hour: 'numeric', minute: '2-digit', hour12: shop.hour12 }).format(at);
  return { fecha, hora };
}

export async function notifyPublicBooking(_db: PrismaClient, shop: PublicShop, booked: Booked): Promise<void> {
  // Demo guiada: quien reserva lee su hora, y siempre con la zona escrita.
  const demo = isGuidedDemo(shop.slug);
  const zone = (demo && booked.visitorTimeZone) || shop.timeZone;
  const parts = confirmationParts({ ...shop, timeZone: zone }, booked.start);
  const fecha = parts.fecha;
  const hora = demo ? withZone(parts.hora, zone) : parts.hora;
  const nombre = sanitizeUserText(booked.name, 80) || 'de nuevo';
  const servicio = sanitizeUserText(booked.serviceName, 80);

  const tasks: Promise<unknown>[] = [
    sendTemplateByPurpose({
      shopId: shop.id,
      to: booked.phone,
      purpose: 'appointment_confirmed',
      variables: { '1': nombre, '2': fecha, '3': hora, '4': servicio },
      // Sin ventana de 24 h el texto libre lo rechaza Meta: o plantilla o nada (E2E-H4).
      strictTemplate: true,
      fallbackText: `Hola, ${nombre}. Tu cita queda confirmada para el ${fecha} a las ${hora}: ${servicio}. Si necesitas cambiarla, escríbenos por aquí.`,
    }),
    notifyOwnerNewBooking({
      shopId: shop.id,
      appointmentId: booked.appointmentId,
      // En la demo hay que mandarle el enlace de la videollamada: el aviso lleva su número.
      clientName: demo ? `${[booked.name, booked.clinicName].map((t) => sanitizeUserText(t ?? '', 80)).filter(Boolean).join(', ')} (+${booked.phone.replace(/\D/g, '')})` : booked.name,
      serviceName: booked.serviceName,
      date: new Date(booked.start),
      professionalName: booked.professionalName,
    }),
    pushAppointmentToCalendar(booked.appointmentId),
  ];
  const results = await Promise.allSettled(tasks);
  for (const r of results) if (r.status === 'rejected') console.error('[public-booking] aviso fallido', r.reason);
}
