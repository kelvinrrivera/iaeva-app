/**
 * Representación pública de los recursos (snake_case, horas con el desfase de la clínica).
 *
 * Esta es la forma contractual de la API v1: cambiarla rompe integraciones ajenas. Añadir
 * campos es compatible; renombrar o quitar no lo es.
 */

import type { Prisma } from '@prisma/client';
import { toZonedIso } from '@/lib/time/zoned';

const ref = { select: { id: true, externalId: true, name: true } } as const;

export const appointmentInclude = {
  service: ref,
  professional: ref,
  client: { select: { id: true, externalId: true, name: true, phoneNumber: true } },
} satisfies Prisma.AppointmentInclude;

export type AppointmentRow = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

export function serializeAppointment(a: AppointmentRow, tz: string) {
  return {
    object: 'appointment',
    id: a.id,
    external_id: a.externalId,
    status: a.status.toLowerCase(),
    start: toZonedIso(a.startTime, tz),
    end: toZonedIso(a.endTime, tz),
    service: { id: a.service.id, external_id: a.service.externalId, name: a.service.name },
    professional: {
      id: a.professional.id,
      external_id: a.professional.externalId,
      name: a.professional.name,
    },
    patient: {
      id: a.client?.id ?? null,
      external_id: a.client?.externalId ?? null,
      name: a.client?.name ?? a.clientName,
      phone: a.client?.phoneNumber ?? a.clientWhatsApp,
    },
    notes: a.notes,
    advance_opt_in: a.advanceOptIn,
    source: a.source ?? 'dashboard',
    created_at: a.createdAt.toISOString(),
    updated_at: a.updatedAt.toISOString(),
  };
}

export const patientSelect = {
  id: true,
  externalId: true,
  name: true,
  phoneNumber: true,
  email: true,
  preferences: true,
  preferredLocale: true,
  isActive: true,
  visitCount: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ClientSelect;

export type PatientRow = Prisma.ClientGetPayload<{ select: typeof patientSelect }>;

export function serializePatient(c: PatientRow) {
  return {
    object: 'patient',
    id: c.id,
    external_id: c.externalId,
    name: c.name,
    phone: c.phoneNumber,
    email: c.email,
    // Lo que el asistente de WhatsApp sabe de la persona. Nunca datos clínicos.
    assistant_notes: c.preferences,
    language: c.preferredLocale,
    active: c.isActive,
    visit_count: c.visitCount,
    created_at: c.createdAt.toISOString(),
    updated_at: c.updatedAt.toISOString(),
  };
}

export function serializeService(s: {
  id: string;
  externalId: string | null;
  name: string;
  description: string | null;
  duration: number;
  bufferTime: number;
  priceMinor: number;
  isActive: boolean;
  isBookable: boolean;
  updatedAt: Date;
}, currency: string) {
  return {
    object: 'service',
    id: s.id,
    external_id: s.externalId,
    name: s.name,
    description: s.description,
    duration_minutes: s.duration,
    buffer_minutes: s.bufferTime,
    price: { amount_minor: s.priceMinor, currency },
    active: s.isActive,
    bookable: s.isBookable,
    updated_at: s.updatedAt.toISOString(),
  };
}

export function serializeProfessional(p: {
  id: string;
  externalId: string | null;
  name: string;
  locationId: string | null;
  updatedAt: Date;
}) {
  return {
    object: 'professional',
    id: p.id,
    external_id: p.externalId,
    name: p.name,
    location_id: p.locationId,
    updated_at: p.updatedAt.toISOString(),
  };
}

export function serializeBlock(
  b: {
    id: string;
    externalId: string | null;
    name: string;
    type: string;
    startTime: Date;
    endTime: Date;
    professionalId: string;
    source: string | null;
    updatedAt: Date;
  },
  tz: string,
) {
  return {
    object: 'block',
    id: b.id,
    external_id: b.externalId,
    professional_id: b.professionalId,
    reason: b.name,
    type: b.type,
    start: toZonedIso(b.startTime, tz),
    end: toZonedIso(b.endTime, tz),
    source: b.source ?? 'dashboard',
    updated_at: b.updatedAt.toISOString(),
  };
}

export function serializeWebhookEndpoint(e: {
  id: string;
  url: string;
  events: string[];
  description: string | null;
  active: boolean;
  disabledAt: Date | null;
  consecutiveFailures: number;
  createdAt: Date;
}) {
  return {
    object: 'webhook_endpoint',
    id: e.id,
    url: e.url,
    events: e.events,
    description: e.description,
    status: e.disabledAt ? 'disabled' : e.active ? 'active' : 'paused',
    consecutive_failures: e.consecutiveFailures,
    created_at: e.createdAt.toISOString(),
  };
}
