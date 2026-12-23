/**
 * Importación de pacientes y citas futuras desde otro programa.
 *
 * Cada fila se valida aquí aunque la pantalla ya la haya leído, y devuelve su propio
 * resultado: una fila mala no tira las demás. Con `dryRun` hace las mismas comprobaciones
 * sin escribir nada.
 *
 * Lo que NO hace:
 *  - no pisa pacientes que ya existen;
 *  - no da permiso de marketing: venir en un listado no es haberlo aceptado;
 *  - no escribe a nadie (los recordatorios normales sí saldrán cuando toque la cita).
 */
import type { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { normalizePhone, phoneLookupVariants } from '@/lib/phone';
import { createBooking, hasBlockingOverlap } from '@/lib/booking/service';
import { parseImportDateTime, plain, type ImportRow } from './csv';

export const MAX_PATIENT_ROWS = 500;
export const MAX_APPOINTMENT_ROWS = 25;

export interface RowResult {
  line: number;
  status: 'ok' | 'exists' | 'error';
  message?: string;
  /** Para la vista previa: cómo se ha entendido la fecha. */
  startsAt?: string;
}

interface ShopInfo { id: string; country: string | null; timezone: string | null }

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const fail = (line: number, message: string): RowResult => ({ line, status: 'error', message });

export async function importPatients(
  db: PrismaClient, shop: ShopInfo, rows: ImportRow[], dryRun: boolean,
): Promise<RowResult[]> {
  const results: RowResult[] = [];
  const valid = new Map<string, { line: number; name: string; email: string | null }>();
  for (const r of rows) {
    const name = text(r.name, 120);
    const phone = normalizePhone(text(r.phone, 40), shop.country);
    if (!name) { results.push(fail(r.line, 'Falta el nombre')); continue; }
    if (!phone) { results.push(fail(r.line, 'Teléfono vacío o no válido')); continue; }
    if (valid.has(phone)) {
      results.push({ line: r.line, status: 'exists', message: `Mismo teléfono que la fila ${valid.get(phone)!.line}` });
      continue;
    }
    const email = text(r.email, 200);
    valid.set(phone, { line: r.line, name, email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null });
  }

  const variantOf = new Map<string, string>();
  for (const phone of valid.keys()) for (const v of phoneLookupVariants(phone)) variantOf.set(v, phone);
  const existing = new Set(
    (await db.client.findMany({
      where: { shopId: shop.id, phoneNumber: { in: [...variantOf.keys()] } }, select: { phoneNumber: true },
    })).map((c) => variantOf.get(c.phoneNumber)),
  );
  const fresh = [...valid].filter(([phone]) => !existing.has(phone));
  if (!dryRun && fresh.length) {
    await db.client.createMany({
      data: fresh.map(([phoneNumber, p]) => ({ shopId: shop.id, phoneNumber, name: p.name, email: p.email })),
      skipDuplicates: true,
    });
  }
  for (const [phone, p] of valid) {
    results.push(existing.has(phone)
      ? { line: p.line, status: 'exists', message: 'Ya está en tu lista; no se cambia' }
      : { line: p.line, status: 'ok' });
  }
  return results.sort((a, b) => a.line - b.line);
}

/** «Dra. Ana Gómez» y «Ana Gómez» son la misma persona. */
const personKey = (v: string) => plain(v).replace(/^(dra?|doctora?|lic|lcda?|lcdo)\s+/, '');

export async function importAppointments(
  db: PrismaClient,
  shop: ShopInfo,
  rows: ImportRow[],
  opts: { dryRun: boolean; defaultServiceId?: string; defaultProfessionalId?: string; now?: Date },
): Promise<RowResult[]> {
  const now = opts.now ?? new Date();
  const [services, team] = await Promise.all([
    db.service.findMany({ where: { shopId: shop.id }, select: { id: true, name: true, duration: true, bufferTime: true } }),
    db.professional.findMany({ where: { shopId: shop.id }, select: { id: true, name: true } }),
  ]);
  const find = <T extends { id: string; name: string }>(
    list: T[], name: string, fallbackId: string | undefined, key: (v: string) => string,
  ): T | undefined => {
    const matches = name ? list.filter((x) => key(x.name) === key(name)) : [];
    // Dos con el mismo nombre: no se elige una al azar.
    if (matches.length === 1) return matches[0];
    return list.find((x) => x.id === fallbackId) ?? (!name && list.length === 1 ? list[0] : undefined);
  };

  const results: RowResult[] = [];
  const planned: { professionalId: string; start: Date; end: Date; line: number }[] = [];
  for (const r of rows) {
    const name = text(r.name, 120);
    const phone = normalizePhone(text(r.phone, 40), shop.country);
    const start = parseImportDateTime(text(r.date, 40), text(r.time, 20), shop.timezone || 'America/Santo_Domingo');
    const serviceName = text(r.service, 120);
    const proName = text(r.professional, 120);
    const service = find(services, serviceName, opts.defaultServiceId, plain);
    const pro = find(team, proName, opts.defaultProfessionalId, personKey);

    if (!name) { results.push(fail(r.line, 'Falta el nombre')); continue; }
    if (!phone) { results.push(fail(r.line, 'Teléfono vacío o no válido')); continue; }
    if (!start) { results.push(fail(r.line, 'Fecha u hora no válida (usa día/mes/año y hora:minutos)')); continue; }
    if (start <= now) { results.push(fail(r.line, 'La cita ya pasó: solo se importan citas futuras')); continue; }
    if (!service) { results.push(fail(r.line, serviceName ? `No tienes el servicio «${serviceName}»` : 'Falta el servicio')); continue; }
    if (!pro) { results.push(fail(r.line, proName ? `No encuentro a «${proName}» en tu equipo` : 'Falta el profesional')); continue; }

    const startsAt = start.toISOString();
    const end = new Date(start.getTime() + (service.duration + (service.bufferTime ?? 0)) * 60_000);
    const idempotencyKey = `import:${createHash('sha256').update(`${phone}|${startsAt}|${pro.id}`).digest('hex').slice(0, 32)}`;

    if (await db.appointment.findFirst({ where: { shopId: shop.id, idempotencyKey }, select: { id: true } })) {
      results.push({ line: r.line, status: 'exists', message: 'Ya estaba importada', startsAt });
      continue;
    }

    if (opts.dryRun) {
      const inFile = planned.find((p) => p.professionalId === pro.id && p.start < end && p.end > start);
      const taken = inFile || (await db.appointment.findFirst({
        where: { shopId: shop.id, professionalId: pro.id, status: { not: 'CANCELLED' }, startTime: { lt: end }, endTime: { gt: start } },
        select: { id: true },
      })) || (await hasBlockingOverlap(db, { shopId: shop.id, professionalId: pro.id, startsAt: start, endsAt: end }));
      if (taken) {
        results.push({ ...fail(r.line, inFile ? `Choca con la cita de la fila ${inFile.line}` : `${pro.name} ya tiene ocupada esa hora`), startsAt });
        continue;
      }
      planned.push({ professionalId: pro.id, start, end, line: r.line });
      results.push({ line: r.line, status: 'ok', startsAt });
      continue;
    }

    // `createBooking` pone a la ficha el nombre que recibe: se conserva el que ya tenía.
    const known = await db.client.findFirst({
      where: { shopId: shop.id, phoneNumber: phone }, select: { name: true },
    });
    const booked = await createBooking(db, { shopId: shop.id }, {
      professionalId: pro.id, serviceId: service.id, clientName: known?.name || name, clientPhone: phone,
      startTime: start, idempotencyKey, source: 'import',
      // La cita ya existe en la vida real, aunque caiga fuera del horario configurado.
      skipBusinessHours: true,
    });
    results.push(booked.ok
      ? { line: r.line, status: 'ok', startsAt }
      : { ...fail(r.line, booked.code === 'SLOT_TAKEN' ? `${pro.name} ya tiene ocupada esa hora` : 'No se pudo crear la cita'), startsAt });
  }
  return results;
}
