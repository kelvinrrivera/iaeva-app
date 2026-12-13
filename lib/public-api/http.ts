/**
 * Infraestructura HTTP de la API pública v1.
 *
 * Cada ruta de `app/api/v1` pasa por `apiHandler`, que resuelve la clave, aplica el límite
 * de peticiones y el alcance, y convierte cualquier `ApiError` en la respuesta de error
 * común. Las rutas solo escriben lógica de negocio.
 */

import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { hashApiKey, looksLikeApiKey, type ApiScope } from './keys';

export interface ApiContext {
  requestId: string;
  keyId: string;
  scopes: string[];
  shop: { id: string; name: string; timezone: string; currency: string; country: string };
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = 'Recurso') =>
  new ApiError(404, 'not_found', `${what} no encontrado.`);

export const invalid = (message: string, details?: unknown) =>
  new ApiError(422, 'validation_error', message, details);

type Handler<P> = (args: {
  req: Request;
  ctx: ApiContext;
  params: P;
}) => Promise<Response | unknown>;

/** Intervalo mínimo entre escrituras de `lastUsedAt` por clave. */
const LAST_USED_EVERY_MS = 5 * 60_000;
const lastUsedWritten = new Map<string, number>();

export function apiHandler<P = Record<string, string>>(
  scope: ApiScope,
  handler: Handler<P>,
) {
  return async (req: Request, route?: { params?: Promise<P> }): Promise<Response> => {
    const requestId = `req_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    try {
      const ctx = await authenticate(req, requestId);

      if (!ctx.scopes.includes(scope)) {
        throw new ApiError(403, 'insufficient_scope', `Esta clave no tiene el permiso «${scope}».`);
      }

      const limit = await checkRateLimit(ctx.keyId, 'publicApi');
      if (!limit.success) {
        throw new ApiError(429, 'rate_limited', `Máximo ${RATE_LIMITS.publicApi} peticiones por minuto por clave.`);
      }

      const params = (route?.params ? await route.params : {}) as P;
      const result = await handler({ req, ctx, params });
      const res = result instanceof Response ? result : json(result);
      res.headers.set('X-Request-Id', requestId);
      res.headers.set('X-RateLimit-Limit', String(RATE_LIMITS.publicApi));
      res.headers.set('X-RateLimit-Remaining', String(limit.remaining));
      return res;
    } catch (error) {
      return errorResponse(error, requestId);
    }
  };
}

export function json(body: unknown, status = 200): Response {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export function errorResponse(error: unknown, requestId: string): Response {
  if (error instanceof ApiError) {
    const res = json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
        request_id: requestId,
      },
      error.status,
    );
    if (error.status === 429) res.headers.set('Retry-After', '60');
    res.headers.set('X-Request-Id', requestId);
    return res;
  }
  console.error('[api/v1] error no controlado', { requestId, error });
  const res = json(
    {
      error: { code: 'internal_error', message: 'Error interno. Si se repite, escríbenos con el request_id.' },
      request_id: requestId,
    },
    500,
  );
  res.headers.set('X-Request-Id', requestId);
  return res;
}

async function authenticate(req: Request, requestId: string): Promise<ApiContext> {
  const header = req.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) {
    throw new ApiError(401, 'unauthorized', 'Falta la cabecera «Authorization: Bearer <clave>».');
  }
  const key = match[1];
  if (!looksLikeApiKey(key)) {
    throw new ApiError(401, 'unauthorized', 'Clave de API no válida.');
  }

  const row = await prisma.apiKey.findUnique({
    where: { hash: hashApiKey(key) },
    select: { id: true, shopId: true, scopes: true, revokedAt: true },
  });
  if (!row || row.revokedAt) {
    throw new ApiError(401, 'unauthorized', 'Clave de API no válida o revocada.');
  }

  const shop = await prisma.shop.findUnique({
    where: { id: row.shopId },
    select: { id: true, name: true, timezone: true, currency: true, country: true },
  });
  if (!shop) throw new ApiError(401, 'unauthorized', 'Clave de API no válida o revocada.');

  const now = Date.now();
  if ((lastUsedWritten.get(row.id) ?? 0) < now - LAST_USED_EVERY_MS) {
    lastUsedWritten.set(row.id, now);
    await prisma.apiKey
      .update({ where: { id: row.id }, data: { lastUsedAt: new Date(now) } })
      .catch(() => undefined);
  }

  return {
    requestId,
    keyId: row.id,
    scopes: row.scopes,
    shop: { ...shop, timezone: shop.timezone || 'America/Santo_Domingo' },
  };
}

// ── Cuerpo y parámetros ─────────────────────────────────────────────────────

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (!text.trim()) return {};
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('not an object');
    }
    return body as Record<string, unknown>;
  } catch {
    throw new ApiError(400, 'invalid_json', 'El cuerpo debe ser un objeto JSON válido.');
  }
}

export function optionalString(
  body: Record<string, unknown>,
  field: string,
  max = 500,
): string | null | undefined {
  const v = body[field];
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'string') throw invalid(`«${field}» debe ser texto.`, { field });
  const t = v.trim();
  if (t.length > max) throw invalid(`«${field}» admite como máximo ${max} caracteres.`, { field });
  return t === '' ? null : t;
}

export function requiredString(body: Record<string, unknown>, field: string, max = 500): string {
  const v = optionalString(body, field, max);
  if (!v) throw invalid(`Falta «${field}».`, { field });
  return v;
}

// ── Identificadores ─────────────────────────────────────────────────────────

/**
 * Un identificador de ruta es el id de IAEVA o `ext:<id externo>`. Devuelve el filtro
 * de Prisma correspondiente, siempre dentro del alcance del tenant.
 */
export function idFilter(raw: string): { id: string } | { externalId: string } {
  const value = decodeURIComponent(raw);
  if (value.startsWith('ext:')) {
    const externalId = value.slice(4);
    if (!externalId) throw notFound();
    return { externalId };
  }
  return { id: value };
}

// ── Paginación ──────────────────────────────────────────────────────────────

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

export function parseLimit(url: URL): number {
  const raw = url.searchParams.get('limit');
  if (raw === null) return DEFAULT_LIMIT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
    throw invalid(`«limit» debe ser un entero entre 1 y ${MAX_LIMIT}.`, { field: 'limit' });
  }
  return n;
}

/**
 * Cursor opaco sobre `(updatedAt, id)`. Ordenar por la fecha de modificación hace que
 * `updated_since` + cursor sirva para sincronizar: se pide todo lo que cambió desde la
 * última pasada, página a página, sin perder filas que cambian mientras tanto.
 */
export function encodeCursor(updatedAt: Date, id: string): string {
  return Buffer.from(`${updatedAt.toISOString()}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(raw: string | null): { updatedAt: Date; id: string } | null {
  if (!raw) return null;
  const decoded = Buffer.from(raw, 'base64url').toString('utf8');
  const [iso, id] = decoded.split('|');
  const updatedAt = new Date(iso ?? '');
  if (!id || Number.isNaN(updatedAt.getTime())) {
    throw invalid('«cursor» no es válido.', { field: 'cursor' });
  }
  return { updatedAt, id };
}

/** Filtro `where` para continuar después del cursor en orden (updatedAt, id) ascendente. */
export function afterCursor(cursor: { updatedAt: Date; id: string } | null) {
  if (!cursor) return {};
  return {
    OR: [
      { updatedAt: { gt: cursor.updatedAt } },
      { updatedAt: cursor.updatedAt, id: { gt: cursor.id } },
    ],
  };
}

export function page<T extends { updatedAt: Date; id: string }, O>(
  rows: T[],
  limit: number,
  serialize: (row: T) => O,
): { data: O[]; has_more: boolean; next_cursor: string | null } {
  const hasMore = rows.length > limit;
  const slice = hasMore ? rows.slice(0, limit) : rows;
  const last = slice[slice.length - 1];
  return {
    data: slice.map(serialize),
    has_more: hasMore,
    next_cursor: hasMore && last ? encodeCursor(last.updatedAt, last.id) : null,
  };
}

export function parseInstantParam(url: URL, field: string, tz: string, parse: (v: unknown, tz: string) => Date | null): Date | undefined {
  const raw = url.searchParams.get(field);
  if (raw === null || raw === '') return undefined;
  const d = parse(raw, tz);
  if (!d) throw invalid(`«${field}» debe ser una fecha ISO 8601.`, { field });
  return d;
}

// ── Escrituras con origen ───────────────────────────────────────────────────

/**
 * Ejecuta escrituras marcando el origen como `api`.
 *
 * Los triggers que encolan webhooks leen `iaeva.source`; así el sistema de la clínica
 * recibe sus propios cambios con `source: "api"` y puede ignorarlos sin crear un bucle.
 */
export async function withApiSource<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('iaeva.source', 'api', true)`;
    return fn(tx);
  });
}

/** ¿Violación de unicidad (p. ej. external_id repetido)? */
export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === 'P2002' || e.code === '23505') return true;
  return typeof e.message === 'string' && /unique constraint/i.test(e.message);
}

export function conflictExternalId(): ApiError {
  return new ApiError(409, 'external_id_taken', 'Ese «external_id» ya está asignado a otro registro de esta clínica.');
}
