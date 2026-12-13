import { prisma } from '@/lib/db';
import {
  apiHandler, ApiError, conflictExternalId, idFilter, isUniqueViolation, notFound, readJson, withApiSource,
} from '@/lib/public-api/http';
import { patientSelect, serializePatient } from '@/lib/public-api/serialize';
import { patientWriteData } from '@/lib/public-api/patients';

type P = { id: string };

async function load(shopId: string, raw: string) {
  const c = await prisma.client.findFirst({ where: { ...idFilter(raw), shopId }, select: patientSelect });
  if (!c) throw notFound('Paciente');
  return c;
}

export const GET = apiHandler<P>('read', async ({ ctx, params }) => serializePatient(await load(ctx.shop.id, params.id)));

export const PATCH = apiHandler<P>('write', async ({ req, ctx, params }) => {
  const current = await load(ctx.shop.id, params.id);
  const data = patientWriteData(ctx, await readJson(req), false);
  if (Object.keys(data).length === 0) return serializePatient(current);
  try {
    const row = await withApiSource((tx) => tx.client.update({ where: { id: current.id }, data, select: patientSelect }));
    return serializePatient(row);
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw data.phoneNumber && data.phoneNumber !== current.phoneNumber
        ? new ApiError(409, 'phone_taken', 'Otro paciente de la clínica ya tiene ese teléfono.')
        : conflictExternalId();
    }
    throw e;
  }
});
