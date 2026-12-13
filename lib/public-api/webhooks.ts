/**
 * Webhooks salientes de la API pública.
 *
 * Los triggers de la base (`iaeva_appointment_webhook`, `iaeva_client_webhook`) encolan
 * una fila en `WebhookDelivery` por cada endpoint interesado, en la misma transacción que
 * el cambio. Así ningún camino de escritura (asistente, panel, API, crons) puede olvidarse
 * de avisar.
 *
 * Este módulo las entrega. El cuerpo se construye **al enviar**, con el estado vigente del
 * recurso: si una cita cambia tres veces antes de la entrega, las tres notificaciones
 * llevan el estado final. El receptor debe tratar cada aviso como «este recurso cambió»,
 * no como un diff.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/security/secret-box';
import {
  appointmentInclude,
  patientSelect,
  serializeAppointment,
  serializePatient,
} from './serialize';

export const WEBHOOK_EVENTS = [
  'appointment.created',
  'appointment.updated',
  'appointment.rescheduled',
  'appointment.cancelled',
  'patient.created',
  'patient.updated',
] as const;

/** Espera tras cada intento fallido. Tras el último, la entrega queda `failed`. */
export const RETRY_DELAYS_MIN = [1, 5, 30, 120, 360, 720, 1440];
export const MAX_ATTEMPTS = RETRY_DELAYS_MIN.length + 1;
/** Intentos fallidos seguidos (en cualquier entrega) que deshabilitan el endpoint. */
export const DISABLE_AFTER_FAILURES = 50;
const TIMEOUT_MS = 10_000;

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString('base64url')}`;
}

export function normalizeEvents(input: unknown): string[] | null {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) return null;
  const allowed = new Set<string>([...WEBHOOK_EVENTS, 'appointment.*', 'patient.*', '*']);
  const out = new Set<string>();
  for (const e of input) {
    if (typeof e !== 'string' || !allowed.has(e)) return null;
    out.add(e);
  }
  // «*» equivale a la lista vacía: todos los eventos.
  return out.has('*') ? [] : [...out];
}

// ── Firma ───────────────────────────────────────────────────────────────────

export function signPayload(secret: string, timestamp: number, body: string): string {
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

/**
 * Verificación de referencia (la misma que documentamos para los integradores). Rechaza
 * firmas de más de `toleranceSec` para que una petición capturada no pueda repetirse.
 */
export function verifySignature(
  secret: string,
  header: string,
  body: string,
  toleranceSec = 300,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > toleranceSec || !parts.v1) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(parts.v1));
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── Destinos permitidos ─────────────────────────────────────────────────────

/** ¿Dirección privada, local o reservada? Un webhook nunca debe apuntar dentro de nuestra red. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === '::' || s === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s);
  }
  return true;
}

/** Validación al registrar la URL. Devuelve el motivo del rechazo o `null`. */
export function checkWebhookUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'La URL no es válida.';
  }
  if (url.protocol !== 'https:') return 'La URL debe usar https.';
  if (url.username || url.password) return 'La URL no puede llevar usuario ni contraseña.';
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || /\.(local|internal|localhost)$/.test(host) || !host.includes('.') && !isIP(host)) {
    return 'La URL debe apuntar a un dominio público.';
  }
  if (isIP(host) && isPrivateAddress(host)) return 'La URL no puede apuntar a una dirección privada.';
  if (raw.length > 2000) return 'La URL es demasiado larga.';
  return null;
}

/** Comprobación en el momento del envío: el DNS puede cambiar después del registro. */
async function resolvesToPublicImpl(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return !isPrivateAddress(host);
  try {
    const addrs = await lookup(host, { all: true, verbatim: true });
    return addrs.length > 0 && addrs.every((a) => !isPrivateAddress(a.address));
  } catch {
    return false;
  }
}

/** Indirección para que las pruebas puedan simular la resolución DNS. */
export const webhookNet = { resolvesToPublic: resolvesToPublicImpl };

// ── Cuerpo del evento ───────────────────────────────────────────────────────

interface DeliveryRow {
  id: string;
  shopId: string;
  endpointId: string;
  eventType: string;
  resourceType: string;
  resourceId: string;
  source: string | null;
  attempts: number;
  createdAt: Date;
}

export async function buildEventBody(d: DeliveryRow, tz: string): Promise<string> {
  let object: unknown = null;
  if (d.resourceType === 'appointment') {
    const a = await prisma.appointment.findFirst({
      where: { id: d.resourceId, shopId: d.shopId },
      include: appointmentInclude,
    });
    object = a ? serializeAppointment(a, tz) : { object: 'appointment', id: d.resourceId, deleted: true };
  } else if (d.resourceType === 'patient') {
    const c = await prisma.client.findFirst({
      where: { id: d.resourceId, shopId: d.shopId },
      select: patientSelect,
    });
    object = c ? serializePatient(c) : { object: 'patient', id: d.resourceId, deleted: true };
  } else {
    object = { object: 'ping', message: 'Webhook de prueba de IAEVA.' };
  }
  return JSON.stringify({
    id: d.id,
    type: d.eventType,
    created_at: d.createdAt.toISOString(),
    source: d.source ?? 'dashboard',
    data: { object },
  });
}

// ── Entrega ─────────────────────────────────────────────────────────────────

export interface AttemptResult {
  ok: boolean;
  statusCode: number | null;
  error: string | null;
}

async function send(url: string, secret: string, d: DeliveryRow, body: string): Promise<AttemptResult> {
  const target = new URL(url);
  if (!(await webhookNet.resolvesToPublic(target.hostname))) {
    return { ok: false, statusCode: null, error: 'El destino resuelve a una dirección privada.' };
  }
  const ts = Math.floor(Date.now() / 1000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'IAEVA-Webhooks/1.0',
        'IAEVA-Event': d.eventType,
        'IAEVA-Delivery': d.id,
        'IAEVA-Signature': signPayload(secret, ts, body),
      },
      body,
    });
    // No se sigue ninguna redirección: podría llevar a una dirección interna.
    await res.body?.cancel().catch(() => undefined);
    if (res.status >= 200 && res.status < 300) return { ok: true, statusCode: res.status, error: null };
    return { ok: false, statusCode: res.status, error: `HTTP ${res.status}` };
  } catch (e) {
    const msg = e instanceof Error ? (e.name === 'TimeoutError' ? 'Tiempo de espera agotado (10 s).' : e.message) : 'Error de red';
    return { ok: false, statusCode: null, error: msg.slice(0, 300) };
  }
}

/** Entrega una fila ya reclamada y registra el resultado. */
export async function deliverOne(d: DeliveryRow): Promise<AttemptResult> {
  const endpoint = await prisma.webhookEndpoint.findUnique({ where: { id: d.endpointId } });
  if (!endpoint || !endpoint.active || endpoint.disabledAt) {
    await prisma.webhookDelivery.update({
      where: { id: d.id },
      data: { status: 'failed', lastError: 'Endpoint eliminado, pausado o deshabilitado.' },
    });
    return { ok: false, statusCode: null, error: 'endpoint_inactive' };
  }
  const shop = await prisma.shop.findUnique({ where: { id: d.shopId }, select: { timezone: true } });
  const body = await buildEventBody(d, shop?.timezone || 'America/Santo_Domingo');
  const secret = decryptSecret(endpoint.secret, { shopId: endpoint.shopId, field: 'webhook_secret' });

  const result = await send(endpoint.url, secret, d, body);
  const attempts = d.attempts + 1;

  if (result.ok) {
    await prisma.$transaction([
      prisma.webhookDelivery.update({
        where: { id: d.id },
        data: { status: 'delivered', attempts, deliveredAt: new Date(), lastStatusCode: result.statusCode, lastError: null },
      }),
      prisma.webhookEndpoint.update({ where: { id: endpoint.id }, data: { consecutiveFailures: 0 } }),
    ]);
    return result;
  }

  const giveUp = attempts >= MAX_ATTEMPTS;
  const delay = RETRY_DELAYS_MIN[Math.min(attempts - 1, RETRY_DELAYS_MIN.length - 1)];
  const failures = endpoint.consecutiveFailures + 1;
  await prisma.$transaction([
    prisma.webhookDelivery.update({
      where: { id: d.id },
      data: {
        status: giveUp ? 'failed' : 'pending',
        attempts,
        nextAttemptAt: new Date(Date.now() + delay * 60_000),
        lastStatusCode: result.statusCode,
        lastError: result.error,
      },
    }),
    prisma.webhookEndpoint.update({
      where: { id: endpoint.id },
      data: {
        consecutiveFailures: failures,
        ...(failures >= DISABLE_AFTER_FAILURES ? { disabledAt: new Date() } : {}),
      },
    }),
  ]);
  return result;
}

/**
 * Reclama y entrega las entregas vencidas. Varias invocaciones en paralelo no se pisan:
 * `FOR UPDATE SKIP LOCKED` reparte las filas y el aplazamiento provisional de
 * `nextAttemptAt` impide que una invocación que muera a medias las deje bloqueadas.
 */
export async function deliverDueWebhooks(opts: { batch?: number; budgetMs?: number } = {}) {
  const batch = opts.batch ?? 50;
  const deadline = Date.now() + (opts.budgetMs ?? 45_000);
  let delivered = 0;
  let failed = 0;

  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<DeliveryRow[]>`
      UPDATE "WebhookDelivery" SET "nextAttemptAt" = now() + interval '3 minutes'
      WHERE id IN (
        SELECT id FROM "WebhookDelivery"
        WHERE status = 'pending' AND "nextAttemptAt" <= now()
        ORDER BY "nextAttemptAt"
        LIMIT ${batch}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, "shopId", "endpointId", "eventType", "resourceType", "resourceId", source, attempts, "createdAt"`;
    if (rows.length === 0) break;

    // Concurrencia limitada: un endpoint lento no debe bloquear a los demás.
    for (let i = 0; i < rows.length; i += 5) {
      const results = await Promise.all(
        rows.slice(i, i + 5).map((r) => deliverOne(r).catch((e) => ({ ok: false, statusCode: null, error: String(e) }))),
      );
      for (const r of results) {
        if (r.ok) delivered++;
        else failed++;
      }
    }
    if (rows.length < batch) break;
  }
  return { delivered, failed };
}

/** Envía un evento `ping` al endpoint ya mismo (botón «Probar»). */
export async function sendTestEvent(endpointId: string, shopId: string): Promise<AttemptResult> {
  const row = await prisma.webhookDelivery.create({
    data: {
      shopId,
      endpointId,
      eventType: 'ping',
      resourceType: 'ping',
      resourceId: endpointId,
      source: 'test',
      // Fuera de la cola: si falla no se reintenta.
      status: 'sending',
    },
  });
  const endpoint = await prisma.webhookEndpoint.findUnique({ where: { id: endpointId } });
  if (!endpoint) return { ok: false, statusCode: null, error: 'endpoint_not_found' };
  const body = await buildEventBody(row, 'UTC');
  const secret = decryptSecret(endpoint.secret, { shopId, field: 'webhook_secret' });
  const result = await send(endpoint.url, secret, row, body);
  await prisma.webhookDelivery.update({
    where: { id: row.id },
    data: {
      status: result.ok ? 'delivered' : 'failed',
      attempts: 1,
      deliveredAt: result.ok ? new Date() : null,
      lastStatusCode: result.statusCode,
      lastError: result.error,
    },
  });
  return result;
}
