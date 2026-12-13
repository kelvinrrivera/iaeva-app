/**
 * API pública v1: el contrato que usan los sistemas de gestión de las clínicas.
 *
 * Se llama a los manejadores de ruta reales contra PostgreSQL, con los triggers de la
 * migración `public_api`, porque lo que más importa probar vive en la frontera:
 * autenticación, aislamiento entre clínicas, idempotencia y que cada cambio encole su
 * webhook con el origen correcto.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';
import { generateApiKey } from '@/lib/public-api/keys';
// `webhooks` importa el cliente global de Prisma: se carga en `beforeAll`, cuando
// DATABASE_URL ya apunta a la base efímera.

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

type Handler = (req: Request, route?: { params?: Promise<Record<string, string>> }) => Promise<Response>;
let routes: Record<string, Record<string, Handler>>;
let webhooks: typeof import('@/lib/public-api/webhooks');

const TZ = 'America/Santo_Domingo'; // UTC-4, sin horario de verano
const DAY = '2027-01-12'; // martes
let shopA: string, shopB: string;
let proA: string, proA2: string, proB: string;
let svcA: string, svcB: string;
let keyA: string, keyReadOnly: string, keyRevoked: string, keyB: string;

async function makeKey(shopId: string, scopes = ['read', 'write'], revoked = false) {
  const k = generateApiKey();
  await prisma.apiKey.create({
    data: { shopId, name: 'test', prefix: k.prefix, hash: k.hash, scopes, revokedAt: revoked ? new Date() : null },
  });
  return k.key;
}

function call(
  route: string,
  method: string,
  opts: { key?: string | null; body?: unknown; query?: string; params?: Record<string, string>; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(opts.headers ?? {}) };
  if (opts.key !== null) headers.authorization = `Bearer ${opts.key ?? keyA}`;
  const req = new Request(`https://app.iaeva.com/api/v1${route}${opts.query ? `?${opts.query}` : ''}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  // Con `params`, el segundo tramo de la ruta es el id: «/appointments/x/cancel» → «/appointments/[id]/cancel».
  const key = opts.params ? route.replace(/^(\/[^/]+)\/[^/]+/, '$1/[id]') : route;
  const handler = routes[key]?.[method];
  if (!handler) throw new Error(`Sin manejador para ${method} ${route}`);
  return handler(req, { params: Promise.resolve(opts.params ?? {}) });
}

async function body(res: Response) {
  return res.json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  // Los módulos de la API usan el cliente global: debe apuntar a la base efímera antes
  // de importarlos.
  process.env.DATABASE_URL = db.url;
  const mod = async (p: string) => (await import(p)) as Record<string, Handler>;
  routes = {
    '/me': await mod('@/app/api/v1/me/route'),
    '/appointments': await mod('@/app/api/v1/appointments/route'),
    '/appointments/[id]': await mod('@/app/api/v1/appointments/[id]/route'),
    '/appointments/[id]/cancel': await mod('@/app/api/v1/appointments/[id]/cancel/route'),
    '/availability': await mod('@/app/api/v1/availability/route'),
    '/patients': await mod('@/app/api/v1/patients/route'),
    '/patients/[id]': await mod('@/app/api/v1/patients/[id]/route'),
    '/professionals/[id]': await mod('@/app/api/v1/professionals/[id]/route'),
    '/blocks': await mod('@/app/api/v1/blocks/route'),
    '/webhook-endpoints': await mod('@/app/api/v1/webhook-endpoints/route'),
  };
  webhooks = await import('@/lib/public-api/webhooks');

  shopA = (await prisma.shop.create({ data: { name: 'Clínica A', timezone: TZ, country: 'DO' } })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica B', timezone: TZ, country: 'DO' } })).id;
  for (const shopId of [shopA, shopB]) {
    for (let d = 0; d < 7; d++) {
      await prisma.shopAvailability.create({ data: { shopId, dayOfWeek: d, startTime: '09:00', endTime: '13:00' } });
    }
  }
  proA = (await prisma.professional.create({ data: { shopId: shopA, name: 'Dra. A', externalId: 'DR-1' } })).id;
  proA2 = (await prisma.professional.create({ data: { shopId: shopA, name: 'Dr. A2' } })).id;
  proB = (await prisma.professional.create({ data: { shopId: shopB, name: 'Dr. B', externalId: 'DR-1' } })).id;
  svcA = (await prisma.service.create({ data: { shopId: shopA, name: 'Limpieza', priceMinor: 1000, duration: 30, serviceType: 'CLEANING', externalId: 'SRV-1' } })).id;
  svcB = (await prisma.service.create({ data: { shopId: shopB, name: 'Consulta', priceMinor: 1000, duration: 30, serviceType: 'CONSULTATION' } })).id;

  keyA = await makeKey(shopA);
  keyReadOnly = await makeKey(shopA, ['read']);
  keyRevoked = await makeKey(shopA, ['read', 'write'], true);
  keyB = await makeKey(shopB);

  // Un endpoint por clínica para que los triggers tengan a quién encolar.
  for (const key of [keyA, keyB]) {
    const res = await call('/webhook-endpoints', 'POST', { key, body: { url: 'https://hooks.example.com/iaeva' } });
    expect(res.status).toBe(201);
  }
}, 180_000);

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

describe('autenticación', () => {
  it('sin cabecera, con clave falsa o revocada → 401', async () => {
    expect((await call('/me', 'GET', { key: null })).status).toBe(401);
    expect((await call('/me', 'GET', { key: 'iaeva_sk_' + 'x'.repeat(40) })).status).toBe(401);
    const r = await call('/me', 'GET', { key: keyRevoked });
    expect(r.status).toBe(401);
    expect((await body(r)).error.code).toBe('unauthorized');
  });

  it('una clave de solo lectura no puede escribir', async () => {
    expect((await call('/me', 'GET', { key: keyReadOnly })).status).toBe(200);
    const r = await call('/patients', 'POST', { key: keyReadOnly, body: { name: 'X', phone: '+18095550000' } });
    expect(r.status).toBe(403);
    expect((await body(r)).error.code).toBe('insufficient_scope');
  });

  it('/me devuelve la clínica de la clave y la zona horaria', async () => {
    const r = await call('/me', 'GET');
    expect(r.headers.get('x-request-id')).toMatch(/^req_/);
    const b = await body(r);
    expect(b).toMatchObject({ id: shopA, timezone: TZ });
  });
});

describe('citas', () => {
  let created: any; // eslint-disable-line @typescript-eslint/no-explicit-any

  it('crea con ids externos y hora local sin desfase', async () => {
    const r = await call('/appointments', 'POST', {
      headers: { 'idempotency-key': 'K-1' },
      body: {
        service_id: 'ext:SRV-1',
        professional_id: 'ext:DR-1',
        start: `${DAY}T10:00:00`,
        patient: { name: 'Pedro Matos', phone: '+1 809 555 1234', external_id: 'PAC-1' },
        external_id: 'CITA-1',
      },
    });
    created = await body(r);
    expect(r.status).toBe(201);
    expect(created).toMatchObject({
      start: `${DAY}T10:00:00-04:00`,
      end: `${DAY}T10:30:00-04:00`,
      status: 'scheduled',
      source: 'api',
      external_id: 'CITA-1',
      professional: { id: proA, external_id: 'DR-1' },
      patient: { name: 'Pedro Matos', phone: '18095551234', external_id: 'PAC-1' },
    });
  });

  it('repetir con la misma Idempotency-Key o el mismo external_id no duplica', async () => {
    const again = await call('/appointments', 'POST', {
      headers: { 'idempotency-key': 'K-1' },
      body: { service_id: svcA, professional_id: proA, start: `${DAY}T10:00:00`, patient: { name: 'Pedro Matos', phone: '+18095551234' } },
    });
    expect(again.status).toBe(200);
    expect((await body(again)).id).toBe(created.id);

    const byExt = await call('/appointments', 'POST', {
      body: { service_id: svcA, professional_id: proA, start: `${DAY}T10:00:00`, patient_id: 'ext:PAC-1', external_id: 'CITA-1' },
    });
    expect(byExt.status).toBe(200);
    expect((await body(byExt)).id).toBe(created.id);
    expect(await prisma.appointment.count({ where: { shopId: shopA } })).toBe(1);
  });

  it('un hueco ocupado → 409; fuera de horario → 422 salvo allow_outside_hours', async () => {
    const taken = await call('/appointments', 'POST', {
      body: { service_id: svcA, professional_id: proA, start: `${DAY}T10:15:00-04:00`, patient: { name: 'Ana', phone: '+18095550001' } },
    });
    expect(taken.status).toBe(409);
    expect((await body(taken)).error.code).toBe('slot_unavailable');

    const late = { service_id: svcA, professional_id: proA, start: `${DAY}T16:00:00`, patient: { name: 'Ana', phone: '+18095550001' } };
    const out = await call('/appointments', 'POST', { body: late });
    expect(out.status).toBe(422);
    expect((await body(out)).error.code).toBe('outside_business_hours');
    const forced = await call('/appointments', 'POST', { body: { ...late, allow_outside_hours: true } });
    expect(forced.status).toBe(201);
  });

  it('no se ve ni se toca nada de otra clínica, ni siquiera con el mismo external_id', async () => {
    expect((await call(`/appointments/${created.id}`, 'GET', { key: keyB, params: { id: created.id } })).status).toBe(404);
    expect((await call('/appointments/ext:CITA-1', 'GET', { key: keyB, params: { id: 'ext:CITA-1' } })).status).toBe(404);
    // `ext:DR-1` existe en ambas: con la clave B resuelve al profesional de B.
    const r = await call('/appointments', 'POST', {
      key: keyB,
      body: { service_id: svcB, professional_id: 'ext:DR-1', start: `${DAY}T10:00:00`, patient: { name: 'Luis', phone: '+18095550002' } },
    });
    expect(r.status).toBe(201);
    expect((await body(r)).professional.id).toBe(proB);
    // Un servicio de A con la clave de B no existe.
    const cross = await call('/appointments', 'POST', {
      key: keyB,
      body: { service_id: svcA, professional_id: proB, start: `${DAY}T11:00:00`, patient: { name: 'Luis', phone: '+18095550002' } },
    });
    expect(cross.status).toBe(404);
  });

  it('reprogramar recalcula el fin y reinicia los recordatorios', async () => {
    await prisma.appointment.update({ where: { id: created.id }, data: { reminder24hSentAt: new Date() } });
    const r = await call(`/appointments/${created.id}`, 'PATCH', {
      params: { id: created.id },
      body: { start: `${DAY}T11:30:00-04:00`, professional_id: proA2 },
    });
    expect(r.status).toBe(200);
    const b = await body(r);
    expect(b).toMatchObject({ start: `${DAY}T11:30:00-04:00`, end: `${DAY}T12:00:00-04:00`, professional: { id: proA2 } });
    const row = await prisma.appointment.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.reminder24hSentAt).toBeNull();
  });

  it('estado por PATCH y cancelación idempotente', async () => {
    const c = await call(`/appointments/${created.id}`, 'PATCH', { params: { id: created.id }, body: { status: 'confirmed' } });
    expect((await body(c)).status).toBe('confirmed');
    const bad = await call(`/appointments/${created.id}`, 'PATCH', { params: { id: created.id }, body: { status: 'cancelled' } });
    expect(bad.status).toBe(422);
    for (let i = 0; i < 2; i++) {
      const x = await call(`/appointments/${created.id}/cancel`, 'POST', { params: { id: created.id }, body: { reason: 'Llamó' } });
      expect(x.status).toBe(200);
      expect((await body(x)).status).toBe('cancelled');
    }
  });

  it('los triggers encolan cada cambio con su origen', async () => {
    const events = await prisma.webhookDelivery.findMany({
      where: { shopId: shopA, resourceId: created.id },
      orderBy: { createdAt: 'asc' },
      select: { eventType: true, source: true },
    });
    expect(events.map((e) => e.eventType)).toEqual([
      'appointment.created',
      'appointment.rescheduled',
      'appointment.updated',
      'appointment.cancelled',
    ]);
    expect(events.every((e) => e.source === 'api')).toBe(true);

    // El paciente creado por la API también llega marcado.
    const patient = await prisma.client.findFirstOrThrow({ where: { shopId: shopA, externalId: 'PAC-1' } });
    const pe = await prisma.webhookDelivery.findMany({ where: { resourceId: patient.id }, select: { eventType: true, source: true } });
    expect(pe).toEqual([{ eventType: 'patient.created', source: 'api' }]);

    // Un cambio hecho fuera de la API (panel, asistente) llega sin origen api.
    await prisma.appointment.update({ where: { id: created.id }, data: { notes: 'desde el panel' } });
    const last = await prisma.webhookDelivery.findFirstOrThrow({
      where: { resourceId: created.id }, orderBy: { createdAt: 'desc' },
    });
    expect(last.source).toBeNull();

    // Las marcas de recordatorio no generan avisos.
    const before = await prisma.webhookDelivery.count({ where: { resourceId: created.id } });
    await prisma.appointment.update({ where: { id: created.id }, data: { reminder1hSentAt: new Date() } });
    expect(await prisma.webhookDelivery.count({ where: { resourceId: created.id } })).toBe(before);

    // Ninguna entrega de A va a un endpoint de B.
    const epB = await prisma.webhookEndpoint.findFirstOrThrow({ where: { shopId: shopB } });
    expect(await prisma.webhookDelivery.count({ where: { shopId: shopA, endpointId: epB.id } })).toBe(0);
  });

  it('listado por modificación con updated_since', async () => {
    const r = await call('/appointments', 'GET', { query: `updated_since=${encodeURIComponent('2000-01-01T00:00:00Z')}&limit=1` });
    const b = await body(r);
    expect(b.data).toHaveLength(1);
    expect(b.has_more).toBe(true);
    const r2 = await call('/appointments', 'GET', { query: `limit=1&cursor=${b.next_cursor}` });
    const b2 = await body(r2);
    expect(b2.data[0].id).not.toBe(b.data[0].id);
  });
});

describe('disponibilidad', () => {
  it('devuelve huecos en la hora de la clínica y respeta bloqueos', async () => {
    const block = await call('/blocks', 'POST', {
      body: { professional_id: proA, start: `${DAY}T09:00:00`, end: `${DAY}T10:00:00`, external_id: 'B-1' },
    });
    expect(block.status).toBe(201);
    // Repetir con el mismo external_id actualiza, no duplica.
    const again = await call('/blocks', 'POST', {
      body: { professional_id: proA, start: `${DAY}T09:00:00`, end: `${DAY}T09:30:00`, external_id: 'B-1' },
    });
    expect(again.status).toBe(200);
    expect(await prisma.timeBlock.count({ where: { externalId: 'B-1' } })).toBe(1);

    const r = await call('/availability', 'GET', { query: `service_id=ext:SRV-1&professional_id=${proA}&date=${DAY}` });
    expect(r.status).toBe(200);
    const b = await body(r);
    const starts: string[] = b.data.map((s: { start: string }) => s.start);
    expect(starts.length).toBeGreaterThan(0);
    expect(starts.every((s) => s.endsWith('-04:00'))).toBe(true);
    expect(starts[0]).toBe(`${DAY}T09:30:00-04:00`);
    expect(starts).not.toContain(`${DAY}T09:00:00-04:00`);
    expect(starts.at(-1)! <= `${DAY}T12:30:00-04:00`).toBe(true);
  });
});

describe('pacientes', () => {
  it('crea, detecta duplicados por teléfono y busca en cualquier formato', async () => {
    const r = await call('/patients', 'POST', {
      body: { name: 'Marta', phone: '809-555-7777', external_id: 'PAC-9', assistant_notes: 'Prefiere la tarde' },
    });
    expect(r.status).toBe(201);
    const p = await body(r);
    expect(p).toMatchObject({ phone: '18095557777', assistant_notes: 'Prefiere la tarde' });

    const dup = await call('/patients', 'POST', { body: { name: 'Marta 2', phone: '+18095557777' } });
    expect(dup.status).toBe(409);
    expect((await body(dup)).error.details.patient_id).toBe(p.id);

    const found = await body(await call('/patients', 'GET', { query: 'phone=%2B1%20809%20555%207777' }));
    expect(found.data.map((x: { id: string }) => x.id)).toEqual([p.id]);

    const upd = await call('/patients/ext:PAC-9', 'PATCH', { params: { id: 'ext:PAC-9' }, body: { email: 'marta@example.com' } });
    expect((await body(upd)).email).toBe('marta@example.com');
  });

  it('external_id repetido → 409', async () => {
    const r = await call('/professionals/ext:DR-1', 'PATCH', { params: { id: proA2 }, body: { external_id: 'DR-1' } });
    expect(r.status).toBe(409);
    expect((await body(r)).error.code).toBe('external_id_taken');
  });
});

describe('entrega de webhooks', () => {
  it('firma, cuerpo con el estado vigente y reintento con espera', async () => {
    const ep = await prisma.webhookEndpoint.findFirstOrThrow({ where: { shopId: shopA } });
    await prisma.webhookDelivery.updateMany({ where: { shopId: { not: shopA } }, data: { status: 'delivered' } });
    const secretPlain = (await import('@/lib/security/secret-box')).decryptSecret(ep.secret, { shopId: shopA, field: 'webhook_secret' });

    const seen: { headers: Headers; body: string }[] = [];
    let fail = true;
    vi.spyOn(webhooks.webhookNet, 'resolvesToPublic').mockResolvedValue(true);
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      seen.push({ headers: new Headers(init.headers), body: String(init.body) });
      return new Response(null, { status: fail ? 503 : 200 });
    }));

    const pending = await prisma.webhookDelivery.count({ where: { shopId: shopA, status: 'pending' } });
    expect(pending).toBeGreaterThan(0);

    const first = await webhooks.deliverDueWebhooks({ budgetMs: 10_000 });
    expect(first.failed).toBe(pending);
    const retry = await prisma.webhookDelivery.findFirstOrThrow({ where: { shopId: shopA, status: 'pending' } });
    expect(retry.attempts).toBe(1);
    expect(retry.lastStatusCode).toBe(503);
    expect(retry.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 50_000);

    const h = seen[0].headers;
    expect(webhooks.verifySignature(secretPlain, h.get('IAEVA-Signature')!, seen[0].body)).toBe(true);
    const evt = JSON.parse(seen[0].body);
    expect(evt.id).toBe(h.get('IAEVA-Delivery'));
    expect(evt.data.object.object).toMatch(/appointment|patient/);

    fail = false;
    await prisma.webhookDelivery.updateMany({ where: { shopId: shopA, status: 'pending' }, data: { nextAttemptAt: new Date(0) } });
    const second = await webhooks.deliverDueWebhooks({ budgetMs: 10_000 });
    expect(second.delivered).toBe(pending);
    expect((await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: ep.id } })).consecutiveFailures).toBe(0);

    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});

describe('reglas de seguridad de webhooks', () => {
  it('solo https a dominios públicos', () => {
    expect(webhooks.checkWebhookUrl('http://example.com/x')).toMatch(/https/);
    expect(webhooks.checkWebhookUrl('https://localhost/x')).not.toBeNull();
    expect(webhooks.checkWebhookUrl('https://10.0.0.5/x')).not.toBeNull();
    expect(webhooks.checkWebhookUrl('https://[::1]/x')).not.toBeNull();
    expect(webhooks.checkWebhookUrl('https://hooks.example.com/iaeva')).toBeNull();
    for (const ip of ['127.0.0.1', '169.254.169.254', '192.168.1.1', '172.20.0.1', '::ffff:10.0.0.1', 'fd00::1']) {
      expect(webhooks.isPrivateAddress(ip)).toBe(true);
    }
    expect(webhooks.isPrivateAddress('8.8.8.8')).toBe(false);
  });

  it('una firma alterada o antigua no verifica', () => {
    const now = Math.floor(Date.now() / 1000);
    const sig = webhooks.signPayload('whsec_x', now, '{"a":1}');
    expect(webhooks.verifySignature('whsec_x', sig, '{"a":1}')).toBe(true);
    expect(webhooks.verifySignature('whsec_x', sig, '{"a":2}')).toBe(false);
    expect(webhooks.verifySignature('whsec_y', sig, '{"a":1}')).toBe(false);
    expect(webhooks.verifySignature('whsec_x', webhooks.signPayload('whsec_x', now - 600, '{"a":1}'), '{"a":1}')).toBe(false);
  });
});
