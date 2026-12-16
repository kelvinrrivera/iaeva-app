/**
 * Conector MCP público de una clínica: los asistentes de IA (ChatGPT, Claude, Gemini…) pueden
 * consultar servicios, ver horarios libres y reservar con las mismas reglas que la página
 * pública `/c/<slug>`. Transporte «Streamable HTTP» sin estado: cada POST trae un mensaje
 * JSON-RPC 2.0 y la respuesta va en JSON.
 *
 * Este módulo no toca la red ni la base de datos: recibe la clínica y las operaciones ya
 * preparadas, para poder probarlo sin servidor.
 */
import type { PublicShop } from '@/lib/public-booking/shop';
import type { BookOutcome, BookRequest, BookFailure } from '@/lib/public-booking/book';
import { parseBookRequest } from '@/lib/public-booking/book';

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];
export const MAX_AVAILABILITY_DAYS = 14;

export interface McpDeps {
  shop: PublicShop;
  now: Date;
  availability(args: { serviceId: string; professionalId: string | null; from: string; days: number }): Promise<Record<string, string[]>>;
  /** Comprueba el límite por teléfono antes de reservar. `false` = demasiadas peticiones. */
  allowPhone(phone: string): Promise<boolean>;
  book(req: BookRequest): Promise<BookOutcome>;
  /** Avisos tras reservar (confirmación al paciente, aviso a la clínica). No debe lanzar. */
  afterBook(outcome: Extract<BookOutcome, { ok: true }>): Promise<void>;
}

type Id = string | number | null;
export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: Id;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const ok = (id: Id, result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result });
const err = (id: Id, code: number, message: string): JsonRpcResponse => ({ jsonrpc: '2.0', id, error: { code, message } });

/** Resultado de herramienta con texto legible y datos estructurados. */
function toolResult(data: unknown, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
    structuredContent: data,
    isError,
  };
}
const toolError = (code: string, message: string, field?: string) =>
  toolResult({ error: code, message, ...(field ? { field } : {}) }, true);

export function toolDefinitions(shop: PublicShop) {
  return [
    {
      name: 'list_services',
      title: 'Servicios de la clínica',
      description: `Lista los servicios que ${shop.name} acepta reservar online, con duración, precio (en unidades menores de ${shop.currency}) y profesionales. Úsalo primero para obtener serviceId.`,
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
      name: 'get_availability',
      title: 'Horarios libres',
      description: `Devuelve los horarios libres por día para un servicio, en la hora local de la clínica (${shop.timeZone}). Las horas están en formato HH:MM de 24 h.`,
      inputSchema: {
        type: 'object',
        properties: {
          serviceId: { type: 'string', description: 'Id del servicio, de list_services.' },
          from: { type: 'string', description: 'Primer día, YYYY-MM-DD. Por defecto, hoy en la clínica.' },
          days: { type: 'integer', minimum: 1, maximum: MAX_AVAILABILITY_DAYS, description: `Días a consultar (1–${MAX_AVAILABILITY_DAYS}). Por defecto 7.` },
          professionalId: { type: 'string', description: 'Opcional: solo los horarios de este profesional.' },
        },
        required: ['serviceId'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
      name: 'book_appointment',
      title: 'Reservar cita',
      description: 'Reserva una cita a nombre del paciente. Pide antes al usuario su nombre y su número de WhatsApp, y confírmale servicio, día y hora. La clínica envía la confirmación por WhatsApp a ese número.',
      inputSchema: {
        type: 'object',
        properties: {
          serviceId: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD, uno de los días de get_availability.' },
          time: { type: 'string', description: 'HH:MM, una de las horas de get_availability para ese día.' },
          name: { type: 'string', description: 'Nombre y apellido del paciente.' },
          phone: { type: 'string', description: 'WhatsApp del paciente, mejor con prefijo internacional (+34…).' },
          professionalId: { type: 'string', description: 'Opcional. Sin él, el primer profesional libre.' },
          notes: { type: 'string', description: 'Opcional: motivo de la consulta u observaciones.' },
        },
        required: ['serviceId', 'date', 'time', 'name', 'phone'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
  ];
}

function serverInstructions(shop: PublicShop): string {
  return [
    `Reservas online de ${shop.name}${shop.address ? ` (${shop.address})` : ''}.`,
    `Las horas son locales de la clínica (${shop.timeZoneLabel}).`,
    'Flujo: list_services → get_availability → confirma con el usuario → book_appointment.',
    'No inventes horarios: reserva solo uno que haya devuelto get_availability.',
  ].join(' ');
}

async function callTool(name: string, args: Record<string, unknown>, deps: McpDeps) {
  const { shop } = deps;
  switch (name) {
    case 'list_services':
      return toolResult({
        clinic: { name: shop.name, address: shop.address, timeZone: shop.timeZone, currency: shop.currency, bookingUrl: `https://app.iaeva.com/c/${shop.slug}` },
        services: shop.services.map((s) => ({
          serviceId: s.id,
          name: s.name,
          description: s.description,
          durationMinutes: s.durationMinutes,
          priceMinor: s.priceMinor,
          prepInstructions: s.prepInstructions,
        })),
        professionals: shop.professionals.map((p) => ({ professionalId: p.id, name: p.name })),
      });

    case 'get_availability': {
      const serviceId = typeof args.serviceId === 'string' ? args.serviceId : '';
      if (!shop.services.some((s) => s.id === serviceId)) return toolError('service_not_found', 'Ese servicio no existe. Usa list_services.', 'serviceId');
      const professionalId = typeof args.professionalId === 'string' && args.professionalId ? args.professionalId : null;
      if (professionalId && !shop.professionals.some((p) => p.id === professionalId)) {
        return toolError('professional_not_found', 'Ese profesional no existe.', 'professionalId');
      }
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: shop.timeZone }).format(deps.now);
      const from = args.from === undefined ? today : args.from;
      if (typeof from !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(from) || Number.isNaN(Date.parse(`${from}T00:00:00Z`))) {
        return toolError('invalid_from', 'from debe ser una fecha YYYY-MM-DD.', 'from');
      }
      const days = args.days === undefined ? 7 : args.days;
      if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > MAX_AVAILABILITY_DAYS) {
        return toolError('invalid_days', `days debe ser un entero entre 1 y ${MAX_AVAILABILITY_DAYS}.`, 'days');
      }
      const byDay = await deps.availability({ serviceId, professionalId, from, days });
      const out = Object.fromEntries(Object.entries(byDay).filter(([, t]) => t.length > 0));
      return toolResult({ timeZone: shop.timeZone, days: out });
    }

    case 'book_appointment': {
      // Los asistentes no reciben las casillas de consentimiento: nada de marketing por esta vía.
      const parsed = parseBookRequest({
        serviceId: args.serviceId,
        professionalId: args.professionalId ?? null,
        date: args.date,
        time: args.time,
        name: args.name,
        phone: args.phone,
        notes: args.notes,
      });
      if ('ok' in parsed) {
        const f = parsed as BookFailure;
        return toolError(f.code, f.message, f.field);
      }
      if (!(await deps.allowPhone(parsed.phone))) return toolError('rate_limited', 'Demasiados intentos con ese número. Prueba más tarde.');
      const outcome = await deps.book(parsed);
      if (!outcome.ok) return toolError(outcome.code, outcome.message, outcome.field);
      await deps.afterBook(outcome);
      return toolResult({
        booked: true,
        start: outcome.start,
        end: outcome.end,
        serviceName: outcome.serviceName,
        professionalName: outcome.professionalName,
        durationMinutes: outcome.durationMinutes,
        priceMinor: outcome.priceMinor,
        message: 'Cita reservada. El paciente recibirá la confirmación por WhatsApp.',
      });
    }

    default:
      return null;
  }
}

/**
 * Procesa un mensaje JSON-RPC. Devuelve `null` para notificaciones y respuestas del cliente,
 * que no llevan respuesta.
 */
export async function handleMcpMessage(msg: unknown, deps: McpDeps): Promise<JsonRpcResponse | null> {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return err(null, -32600, 'Invalid Request');
  const m = msg as Record<string, unknown>;
  const hasId = 'id' in m && (typeof m.id === 'string' || typeof m.id === 'number');
  const id: Id = hasId ? (m.id as string | number) : null;
  if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') return hasId ? err(id, -32600, 'Invalid Request') : null;
  if (!hasId) return null; // notificación (p. ej. notifications/initialized)

  const params = (m.params && typeof m.params === 'object' ? m.params : {}) as Record<string, unknown>;

  switch (m.method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
      return ok(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: `iaeva-${deps.shop.slug}`, title: `Reservas de ${deps.shop.name}`, version: '1.0.0' },
        instructions: serverInstructions(deps.shop),
      });
    }
    case 'ping':
      return ok(id, {});
    case 'tools/list':
      return ok(id, { tools: toolDefinitions(deps.shop) });
    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : '';
      const args = (params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? params.arguments : {}) as Record<string, unknown>;
      try {
        const result = await callTool(name, args, deps);
        if (!result) return err(id, -32602, `Unknown tool: ${name}`);
        return ok(id, result);
      } catch (e) {
        console.error('[mcp] tool error', name, e);
        return ok(id, toolError('internal_error', 'No se pudo completar la operación. Inténtalo de nuevo.'));
      }
    }
    case 'resources/list':
      return ok(id, { resources: [] });
    case 'prompts/list':
      return ok(id, { prompts: [] });
    default:
      return err(id, -32601, 'Method not found');
  }
}
