import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { normalizePhone, phoneLookupVariants } from '@/lib/phone';
import { parseApiDateTime } from '@/lib/time/zoned';
import {
  afterCursor, apiHandler, conflictExternalId, decodeCursor, invalid, isUniqueViolation, json, page,
  parseInstantParam, parseLimit, readJson, withApiSource,
} from '@/lib/public-api/http';
import { patientSelect, serializePatient } from '@/lib/public-api/serialize';
import { patientWriteData } from '@/lib/public-api/patients';

/** GET /v1/patients?phone=…|external_id=…|updated_since=… */
export const GET = apiHandler('read', async ({ req, ctx }) => {
  const url = new URL(req.url);
  const limit = parseLimit(url);
  const cursor = decodeCursor(url.searchParams.get('cursor'));
  const where: Prisma.ClientWhereInput = { shopId: ctx.shop.id, ...afterCursor(cursor) };

  const updatedSince = parseInstantParam(url, 'updated_since', ctx.shop.timezone, parseApiDateTime);
  if (updatedSince) where.updatedAt = { gte: updatedSince };
  const ext = url.searchParams.get('external_id');
  if (ext) where.externalId = ext;
  const phone = url.searchParams.get('phone');
  if (phone) {
    const n = normalizePhone(phone, ctx.shop.country);
    if (!n) throw invalid('«phone» no es un teléfono válido.', { field: 'phone' });
    where.phoneNumber = { in: phoneLookupVariants(n) };
  }

  const rows = await prisma.client.findMany({
    where,
    select: patientSelect,
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take: limit + 1,
  });
  return { object: 'list', ...page(rows, limit, serializePatient) };
});

/**
 * POST /v1/patients — crea un paciente. Si el teléfono ya existe en la clínica devuelve
 * 409 con el id existente, para que tu sistema lo enlace con PATCH en lugar de duplicarlo.
 */
export const POST = apiHandler('write', async ({ req, ctx }) => {
  const body = await readJson(req);
  const data = patientWriteData(ctx, body, true);
  const existing = await prisma.client.findUnique({
    where: { shopId_phoneNumber: { shopId: ctx.shop.id, phoneNumber: data.phoneNumber! } },
    select: { id: true },
  });
  if (existing) {
    return json({
      error: {
        code: 'patient_exists',
        message: 'Ya existe un paciente con ese teléfono. Usa PATCH /v1/patients/{id} para enlazarlo.',
        details: { patient_id: existing.id },
      },
      request_id: ctx.requestId,
    }, 409);
  }
  try {
    const row = await withApiSource((tx) =>
      tx.client.create({ data: { ...data, shopId: ctx.shop.id, phoneNumber: data.phoneNumber! }, select: patientSelect }));
    return json(serializePatient(row), 201);
  } catch (e) {
    if (isUniqueViolation(e)) throw conflictExternalId();
    throw e;
  }
});
