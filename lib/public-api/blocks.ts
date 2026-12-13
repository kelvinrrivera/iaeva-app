/**
 * Bloqueos de agenda desde el sistema de la clínica.
 *
 * Es la forma de sincronizar «este profesional está ocupado» sin mandar datos del paciente:
 * citas que viven solo en el otro sistema, cirugías, guardias. El asistente no ofrece esos
 * huecos y `createBooking` los rechaza.
 */

import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { parseApiDateTime } from '@/lib/time/zoned';
import { ApiError, idFilter, invalid, notFound, optionalString, type ApiContext } from './http';
import { resolveRef } from './appointments';
import { serializeBlock } from './serialize';

const MAX_SPAN_MS = 62 * 86_400_000;

export async function loadBlock(ctx: ApiContext, raw: string) {
  const b = await prisma.timeBlock.findFirst({ where: { ...idFilter(raw), professional: { shopId: ctx.shop.id } } });
  if (!b) throw notFound('Bloqueo');
  return b;
}

export async function blockWriteData(ctx: ApiContext, body: Record<string, unknown>, current?: { startTime: Date; endTime: Date }) {
  const tz = ctx.shop.timezone;
  const data: Prisma.TimeBlockUncheckedUpdateInput & { professionalId?: string } = {};
  if (body.professional_id !== undefined || !current) {
    data.professionalId = await resolveRef(ctx, 'professional', body.professional_id, 'professional_id');
  }
  const start = body.start !== undefined || !current ? parseApiDateTime(body.start, tz) : current.startTime;
  const end = body.end !== undefined || !current ? parseApiDateTime(body.end, tz) : current.endTime;
  if (!start) throw invalid('«start» debe ser una fecha-hora ISO 8601.', { field: 'start' });
  if (!end) throw invalid('«end» debe ser una fecha-hora ISO 8601.', { field: 'end' });
  if (end <= start) throw invalid('«end» debe ser posterior a «start».', { field: 'end' });
  if (end.getTime() - start.getTime() > MAX_SPAN_MS) throw invalid('Un bloqueo no puede durar más de 62 días.', { field: 'end' });
  data.startTime = start;
  data.endTime = end;
  const reason = optionalString(body, 'reason', 200);
  if (reason !== undefined || !current) data.name = reason || 'Ocupado (sistema de gestión)';
  return data;
}

export async function upsertBlock(ctx: ApiContext, body: Record<string, unknown>) {
  const externalId = optionalString(body, 'external_id', 200) ?? null;
  if (externalId) {
    const existing = await prisma.timeBlock.findFirst({
      where: { externalId, professional: { shopId: ctx.shop.id } },
    });
    if (existing) {
      const data = await blockWriteData(ctx, body, existing);
      const row = await prisma.timeBlock.update({ where: { id: existing.id }, data });
      return { created: false, block: serializeBlock(row, ctx.shop.timezone) };
    }
  }
  const data = await blockWriteData(ctx, body);
  if (!data.professionalId) throw new ApiError(422, 'validation_error', 'Falta «professional_id».');
  const row = await prisma.timeBlock.create({
    data: {
      professionalId: data.professionalId,
      name: data.name as string,
      type: 'EXTERNAL',
      startTime: data.startTime as Date,
      endTime: data.endTime as Date,
      externalId,
      source: 'api',
    },
  });
  return { created: true, block: serializeBlock(row, ctx.shop.timezone) };
}
