import type { AppointmentStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { parseApiDateTime } from '@/lib/time/zoned';
import {
  afterCursor, apiHandler, decodeCursor, invalid, json, page, parseInstantParam, parseLimit, readJson,
} from '@/lib/public-api/http';
import { appointmentInclude, serializeAppointment } from '@/lib/public-api/serialize';
import { createAppointment, resolveRef } from '@/lib/public-api/appointments';

const STATUSES: Record<string, AppointmentStatus> = {
  scheduled: 'SCHEDULED', confirmed: 'CONFIRMED', in_progress: 'IN_PROGRESS',
  completed: 'COMPLETED', cancelled: 'CANCELLED', no_show: 'NO_SHOW',
};

/** GET /v1/appointments — lista por fecha de modificación, para sincronizar. */
export const GET = apiHandler('read', async ({ req, ctx }) => {
  const url = new URL(req.url);
  const tz = ctx.shop.timezone;
  const limit = parseLimit(url);
  const cursor = decodeCursor(url.searchParams.get('cursor'));
  const updatedSince = parseInstantParam(url, 'updated_since', tz, parseApiDateTime);
  const from = parseInstantParam(url, 'from', tz, parseApiDateTime);
  const to = parseInstantParam(url, 'to', tz, parseApiDateTime);

  const where: Prisma.AppointmentWhereInput = { shopId: ctx.shop.id, ...afterCursor(cursor) };
  if (updatedSince) where.updatedAt = { gte: updatedSince };
  if (from || to) where.startTime = { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) };

  const status = url.searchParams.get('status');
  if (status) {
    const list = status.split(',').map((s) => STATUSES[s.trim()]);
    if (list.some((s) => !s)) throw invalid(`«status» admite: ${Object.keys(STATUSES).join(', ')}.`, { field: 'status' });
    where.status = { in: list };
  }
  const pro = url.searchParams.get('professional_id');
  if (pro) where.professionalId = await resolveRef(ctx, 'professional', pro, 'professional_id');
  const patient = url.searchParams.get('patient_id');
  if (patient) {
    const c = await prisma.client.findFirst({
      where: { shopId: ctx.shop.id, ...(patient.startsWith('ext:') ? { externalId: patient.slice(4) } : { id: patient }) },
      select: { id: true },
    });
    where.clientId = c?.id ?? '__none__';
  }

  const rows = await prisma.appointment.findMany({
    where,
    include: appointmentInclude,
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take: limit + 1,
  });
  return { object: 'list', ...page(rows, limit, (r) => serializeAppointment(r, tz)) };
});

/** POST /v1/appointments — crea una cita con las mismas reglas que el asistente. */
export const POST = apiHandler('write', async ({ req, ctx }) => {
  const body = await readJson(req);
  const key = req.headers.get('idempotency-key');
  if (key !== null && (key.length < 1 || key.length > 200)) {
    throw invalid('«Idempotency-Key» debe tener entre 1 y 200 caracteres.');
  }
  const { created, appointment } = await createAppointment(ctx, body, key);
  return json(appointment, created ? 201 : 200);
});
