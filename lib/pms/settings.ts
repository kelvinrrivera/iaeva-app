/** Lo que se hace desde Ajustes → Integraciones: conectar, emparejar y resolver conflictos. */
import type { PrismaClient } from '@prisma/client';
import { ApiError, invalid, notFound } from '@/lib/public-api/http';
import { isPmsProvider, PMS_LABEL, PmsClient, PmsError, type PmsProvider } from './client';
import { clientFor, pickStates, sealToken } from './connection';
import { pushAppointmentChange } from './push';
import { syncPms } from './sync';

const MESSAGE: Record<string, (label: string) => string> = {
  auth: (l) => `${l} no acepta ese token. Cópialo entero y revisa que tenga permiso para agendas, citas, pacientes, profesionales y sucursales.`,
  rate: (l) => `${l} ha recibido demasiadas peticiones. Espera un minuto y vuelve a intentarlo.`,
  rejected: (l) => `${l} rechazó la consulta. Revisa los permisos del token.`,
  unavailable: (l) => `${l} no responde ahora mismo. Vuelve a intentarlo en unos minutos.`,
};

async function talk<T>(provider: PmsProvider, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!(e instanceof PmsError)) throw e;
    throw new ApiError(e.kind === 'unavailable' || e.kind === 'rate' ? 503 : 422, `pms_${e.kind}`, MESSAGE[e.kind](PMS_LABEL[provider]));
  }
}

async function catalog(client: PmsClient) {
  const [branches, professionals] = await Promise.all([client.branches(), client.professionals()]);
  return { branches, professionals };
}

export async function pmsOverview(db: PrismaClient, shopId: string) {
  const [conn, team, shop] = await Promise.all([
    db.pmsConnection.findUnique({ where: { shopId }, include: { professionals: true } }),
    db.professional.findMany({ where: { shopId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    db.shop.findUnique({ where: { id: shopId }, select: { timezone: true } }),
  ]);
  if (!conn) return { connection: null, team, conflicts: [], pending: 0, timezone: shop?.timezone ?? null };
  const links = await db.pmsAppointmentLink.findMany({
    where: { connectionId: conn.id, state: 'CONFLICT' }, orderBy: { updatedAt: 'desc' }, take: 20,
  });
  const appts = new Map((await db.appointment.findMany({
    where: { shopId, id: { in: links.map((l) => l.appointmentId) } }, select: { id: true, clientName: true, startTime: true, status: true },
  })).map((a) => [a.id, a]));
  return {
    connection: {
      provider: conn.provider, status: conn.status, lastSyncAt: conn.lastSyncAt, lastError: conn.lastError,
      canConfirm: conn.confirmStateId !== null,
      links: conn.professionals.map((p) => ({ professionalId: p.professionalId, externalId: p.externalId, branchId: p.branchId })),
    },
    team,
    pending: await db.pmsAppointmentLink.count({ where: { connectionId: conn.id, state: 'PENDING' } }),
    conflicts: links.map((l) => {
      const a = appts.get(l.appointmentId);
      return { id: l.id, reason: l.lastError, clientName: a?.clientName ?? null, startTime: a?.startTime ?? l.pushedStart, status: a?.status ?? null };
    }),
    timezone: shop?.timezone ?? null,
  };
}

/** Comprueba el token leyendo de verdad y lo guarda. Sirve también para cambiarlo. */
export async function connectPms(db: PrismaClient, shopId: string, body: { provider?: unknown; token?: unknown }) {
  if (!isPmsProvider(body.provider)) throw invalid('Elige Dentalink o Medilink.', { field: 'provider' });
  const provider = body.provider;
  const token = typeof body.token === 'string' ? body.token.trim().replace(/^Token\s+/i, '') : '';
  if (!token || token.length > 2000 || !/^[\x21-\x7e]+$/.test(token)) throw invalid('Pega el token completo, sin espacios.', { field: 'token' });
  const current = await db.pmsConnection.findUnique({ where: { shopId } });
  if (current && current.provider !== provider) {
    throw new ApiError(409, 'pms_other_provider', `Ya está conectado ${PMS_LABEL[current.provider as PmsProvider]}. Desconéctalo antes.`);
  }
  const client = new PmsClient(provider, token);
  const { branches, professionals, states } = await talk(provider, async () => ({ ...(await catalog(client)), states: pickStates(await client.states()) }));
  if (!professionals.length || !branches.length) throw invalid(`Ese token no ve ningún profesional o sucursal en ${PMS_LABEL[provider]}.`);
  if (states.cancelStateId === null) throw invalid(`No encontramos en ${PMS_LABEL[provider]} un estado de cita para anular. Actívalo y vuelve a probar.`);

  const data = { token: sealToken(shopId, token), ...states, lastError: null };
  await db.pmsConnection.upsert({ where: { shopId }, update: data, create: { shopId, provider, ...data } });
  // Con el token nuevo, lo que se quedó esperando sale ya.
  if (current?.status === 'active') {
    await db.pmsAppointmentLink.updateMany({ where: { connectionId: current.id, state: 'PENDING' }, data: { nextAttemptAt: null } });
  }
  return { branches, professionals };
}

export async function pmsOptions(db: PrismaClient, shopId: string) {
  const conn = await db.pmsConnection.findUnique({ where: { shopId } });
  if (!conn) throw notFound('Conexión');
  return talk(conn.provider as PmsProvider, () => catalog(clientFor(conn)));
}

/** Empareja profesionales, activa la conexión e iguala la agenda por primera vez. */
export async function activatePms(db: PrismaClient, shopId: string, input: unknown) {
  const conn = await db.pmsConnection.findUnique({ where: { shopId } });
  if (!conn) throw notFound('Conexión');
  const links = (Array.isArray(input) ? input : []) as { professionalId?: unknown; externalId?: unknown; branchId?: unknown }[];
  if (!links.length) throw invalid('Empareja al menos un profesional.');

  const team = new Set((await db.professional.findMany({ where: { shopId }, select: { id: true } })).map((p) => p.id));
  const { branches, professionals } = await pmsOptions(db, shopId);
  const seen = new Set<string>();
  const rows = links.map((l) => {
    const pro = professionals.find((p) => p.id === l.externalId);
    const branch = branches.find((b) => b.id === l.branchId);
    if (typeof l.professionalId !== 'string' || !team.has(l.professionalId) || !pro || !branch) {
      throw invalid('Hay un profesional o una sucursal que no existe. Vuelve a elegirlos.');
    }
    for (const key of [`p:${l.professionalId}`, `e:${pro.id}:${branch.id}`]) {
      if (seen.has(key)) throw invalid(`${pro.name} está elegido dos veces.`);
      seen.add(key);
    }
    return { connectionId: conn.id, professionalId: l.professionalId, externalId: pro.id, branchId: branch.id, intervalMinutes: pro.intervalMinutes };
  });

  await db.$transaction([
    db.pmsProfessional.deleteMany({ where: { connectionId: conn.id } }),
    db.pmsProfessional.createMany({ data: rows }),
    // Quien ya no está emparejado se queda sin bloqueos; los demás los rehace la lectura.
    db.timeBlock.deleteMany({ where: { source: 'pms', professional: { shopId }, professionalId: { notIn: rows.map((r) => r.professionalId) } } }),
    db.pmsConnection.update({
      where: { id: conn.id }, data: { status: 'active', activatedAt: conn.activatedAt ?? new Date(), lastFarSyncAt: null },
    }),
  ]);
  return syncPms(db, shopId);
}

/** `retry`: volver a enviarla. `dismiss`: la clínica ya la corrigió a mano. */
export async function resolveConflict(db: PrismaClient, shopId: string, id: string, action: unknown) {
  if (action !== 'retry' && action !== 'dismiss') throw invalid('Acción no válida.');
  const link = await db.pmsAppointmentLink.findFirst({ where: { id, state: 'CONFLICT', connection: { shopId } } });
  if (!link) throw notFound('Conflicto');
  if (action === 'dismiss') {
    await db.pmsAppointmentLink.delete({ where: { id } });
    return { resolved: true };
  }
  await db.pmsAppointmentLink.update({ where: { id }, data: { state: 'PENDING', attempts: 0, nextAttemptAt: new Date(0), lastError: null } });
  await pushAppointmentChange(db, link.appointmentId);
  const after = await db.pmsAppointmentLink.findUnique({ where: { id }, select: { state: true } });
  return { resolved: after?.state === 'SYNCED' };
}
