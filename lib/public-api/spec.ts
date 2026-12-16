/**
 * Descripción de la API pública v1: fuente única de verdad.
 *
 * De aquí salen `/api/v1/openapi.json` (para generar clientes o importar en Postman) y la
 * referencia de `/developers`. Si cambias una ruta, cambia esto en el mismo commit.
 */

import type { WEBHOOK_EVENTS } from './webhooks';

export const API_BASE = 'https://app.iaeva.com/api/v1';

export interface Field {
  name: string;
  type: string;
  required?: boolean;
  description: string;
}

export interface Endpoint {
  id: string;
  group: 'Clínica' | 'Catálogo' | 'Disponibilidad' | 'Citas' | 'Pacientes' | 'Bloqueos' | 'Webhooks';
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  scope: 'read' | 'write';
  summary: string;
  description?: string;
  query?: Field[];
  body?: Field[];
  headers?: Field[];
  example?: { request?: unknown; response: unknown; status?: number };
  errors?: string[];
}

const ID = '`id` de IAEVA o `ext:<tu id>`';

const APPOINTMENT_EXAMPLE = {
  object: 'appointment',
  id: 'cm4x9k2p10001',
  external_id: 'CITA-88213',
  status: 'scheduled',
  start: '2026-12-15T09:30:00-04:00',
  end: '2026-12-15T10:00:00-04:00',
  service: { id: 'cm4srv01', external_id: 'SRV-12', name: 'Limpieza dental' },
  professional: { id: 'cm4pro01', external_id: 'DR-04', name: 'Dra. Ana Pérez' },
  patient: { id: 'cm4cli01', external_id: 'PAC-5521', name: 'Pedro Matos', phone: '18095551234' },
  notes: null,
  advance_opt_in: true,
  source: 'api',
  created_at: '2026-12-13T14:02:11.000Z',
  updated_at: '2026-12-13T14:02:11.000Z',
};

const PATIENT_EXAMPLE = {
  object: 'patient',
  id: 'cm4cli01',
  external_id: 'PAC-5521',
  name: 'Pedro Matos',
  phone: '18095551234',
  email: 'pedro@example.com',
  assistant_notes: 'Prefiere citas por la mañana. Le gusta que le traten de usted.',
  language: 'es',
  active: true,
  visit_count: 4,
  created_at: '2026-09-02T10:00:00.000Z',
  updated_at: '2026-12-13T14:02:11.000Z',
};

const BLOCK_EXAMPLE = {
  object: 'block',
  id: 'cm4blk01',
  external_id: 'AGENDA-7781',
  professional_id: 'cm4pro01',
  reason: 'Ocupado (sistema de gestión)',
  type: 'EXTERNAL',
  start: '2026-12-15T11:00:00-04:00',
  end: '2026-12-15T12:00:00-04:00',
  source: 'api',
  updated_at: '2026-12-13T14:02:11.000Z',
};

const list = (item: unknown) => ({ object: 'list', data: [item], has_more: false, next_cursor: null });

const PAGINATION: Field[] = [
  { name: 'limit', type: 'integer', description: 'Entre 1 y 200. Por defecto 50.' },
  { name: 'cursor', type: 'string', description: 'El `next_cursor` de la página anterior.' },
];

export const ENDPOINTS: Endpoint[] = [
  {
    id: 'me', group: 'Clínica', method: 'GET', path: '/me', scope: 'read',
    summary: 'Comprobar la conexión',
    description: 'Devuelve la clínica a la que pertenece la clave, con su zona horaria. Es la primera llamada que conviene hacer.',
    example: { response: { object: 'clinic', id: 'cm4shop01', name: 'Clínica Dental Sonrisa', timezone: 'America/Santo_Domingo', currency: 'DOP', country: 'DO', scopes: ['read', 'write'] } },
  },
  {
    id: 'services.list', group: 'Catálogo', method: 'GET', path: '/services', scope: 'read',
    summary: 'Listar servicios',
    description: 'El catálogo se gestiona en IAEVA. Usa `PATCH` para guardar tu id en cada servicio y después referirte a él como `ext:<tu id>`.',
    example: { response: list({ object: 'service', id: 'cm4srv01', external_id: 'SRV-12', name: 'Limpieza dental', description: null, duration_minutes: 30, buffer_minutes: 0, price: { amount_minor: 250000, currency: 'DOP' }, active: true, bookable: true, updated_at: '2026-12-01T09:00:00.000Z' }) },
  },
  {
    id: 'services.get', group: 'Catálogo', method: 'GET', path: '/services/{id}', scope: 'read',
    summary: 'Ver un servicio', description: `Acepta ${ID}.`,
    example: { response: { object: 'service', id: 'cm4srv01', external_id: 'SRV-12', name: 'Limpieza dental' } },
  },
  {
    id: 'services.update', group: 'Catálogo', method: 'PATCH', path: '/services/{id}', scope: 'write',
    summary: 'Enlazar un servicio con tu sistema',
    body: [{ name: 'external_id', type: 'string | null', description: 'Tu id del servicio. Único por clínica.' }],
    example: { request: { external_id: 'SRV-12' }, response: { object: 'service', id: 'cm4srv01', external_id: 'SRV-12' } },
    errors: ['external_id_taken'],
  },
  {
    id: 'professionals.list', group: 'Catálogo', method: 'GET', path: '/professionals', scope: 'read',
    summary: 'Listar profesionales',
    example: { response: list({ object: 'professional', id: 'cm4pro01', external_id: 'DR-04', name: 'Dra. Ana Pérez', location_id: null, updated_at: '2026-12-01T09:00:00.000Z' }) },
  },
  {
    id: 'professionals.get', group: 'Catálogo', method: 'GET', path: '/professionals/{id}', scope: 'read',
    summary: 'Ver un profesional', description: `Acepta ${ID}.`,
    example: { response: { object: 'professional', id: 'cm4pro01', external_id: 'DR-04', name: 'Dra. Ana Pérez' } },
  },
  {
    id: 'professionals.update', group: 'Catálogo', method: 'PATCH', path: '/professionals/{id}', scope: 'write',
    summary: 'Enlazar un profesional con tu sistema',
    body: [{ name: 'external_id', type: 'string | null', description: 'Tu id del profesional. Único por clínica.' }],
    example: { request: { external_id: 'DR-04' }, response: { object: 'professional', id: 'cm4pro01', external_id: 'DR-04' } },
    errors: ['external_id_taken'],
  },
  {
    id: 'availability', group: 'Disponibilidad', method: 'GET', path: '/availability', scope: 'read',
    summary: 'Huecos libres',
    description: 'Los mismos huecos que ofrece el asistente de WhatsApp: horario de la clínica y del profesional, citas, bloqueos, duración y margen del servicio.',
    query: [
      { name: 'service_id', type: 'string', required: true, description: ID },
      { name: 'date', type: 'YYYY-MM-DD', required: true, description: 'Fecha local de la clínica.' },
      { name: 'professional_id', type: 'string', description: `${ID}. Sin él, todos los profesionales.` },
      { name: 'days', type: 'integer', description: 'Días a partir de `date`, de 1 a 7. Por defecto 1.' },
    ],
    example: { response: { object: 'availability', service_id: 'cm4srv01', timezone: 'America/Santo_Domingo', data: [{ start: '2026-12-15T09:00:00-04:00', end: '2026-12-15T09:30:00-04:00', professional_id: 'cm4pro01', professional_external_id: 'DR-04' }] } },
  },
  {
    id: 'appointments.list', group: 'Citas', method: 'GET', path: '/appointments', scope: 'read',
    summary: 'Listar citas',
    description: 'Ordenadas por fecha de modificación. Para sincronizar, guarda el `updated_at` más reciente que hayas visto y pide `updated_since` en la siguiente pasada.',
    query: [
      { name: 'updated_since', type: 'datetime', description: 'Solo las modificadas desde ese instante (incluido).' },
      { name: 'from', type: 'datetime', description: 'Inicio de la cita ≥ `from`.' },
      { name: 'to', type: 'datetime', description: 'Inicio de la cita < `to`.' },
      { name: 'status', type: 'string', description: 'Uno o varios separados por comas: scheduled, confirmed, in_progress, completed, cancelled, no_show.' },
      { name: 'professional_id', type: 'string', description: ID },
      { name: 'patient_id', type: 'string', description: ID },
      ...PAGINATION,
    ],
    example: { response: { object: 'list', data: [APPOINTMENT_EXAMPLE], has_more: true, next_cursor: 'MjAyNi0xMi0xM1QxNDowMjoxMS4wMDBafGNtNHg5azJwMTAwMDE' } },
  },
  {
    id: 'appointments.create', group: 'Citas', method: 'POST', path: '/appointments', scope: 'write',
    summary: 'Crear una cita',
    description: 'Aplica las mismas reglas que el asistente: la duración sale del servicio y se rechazan los solapes. El paciente se crea si no existe (se identifica por teléfono). Devuelve 201 si la crea y 200 si ya existía (misma `Idempotency-Key` o mismo `external_id`).',
    headers: [{ name: 'Idempotency-Key', type: 'string', description: 'Recomendado. Repetir la petición con la misma clave devuelve la misma cita en lugar de crear otra.' }],
    body: [
      { name: 'service_id', type: 'string', required: true, description: ID },
      { name: 'professional_id', type: 'string', required: true, description: ID },
      { name: 'start', type: 'datetime', required: true, description: 'Inicio. Sin desfase se interpreta como hora local de la clínica.' },
      { name: 'patient_id', type: 'string', description: `${ID}. O bien envía \`patient\`.` },
      { name: 'patient', type: 'object', description: '`{ name, phone, external_id? }`. Teléfono en formato internacional.' },
      { name: 'external_id', type: 'string', description: 'Tu id de la cita.' },
      { name: 'notes', type: 'string', description: 'Notas internas. No se envían al paciente.' },
      { name: 'allow_outside_hours', type: 'boolean', description: 'Acepta la cita aunque caiga fuera del horario configurado en IAEVA. Los solapes se siguen rechazando.' },
      { name: 'advance_opt_in', type: 'boolean', description: 'El paciente quiere que le avisen por WhatsApp si se libera un hueco antes para adelantar la cita. Solo con su consentimiento.' },
    ],
    example: {
      status: 201,
      request: { service_id: 'ext:SRV-12', professional_id: 'ext:DR-04', start: '2026-12-15T09:30:00', patient: { name: 'Pedro Matos', phone: '+18095551234', external_id: 'PAC-5521' }, external_id: 'CITA-88213' },
      response: APPOINTMENT_EXAMPLE,
    },
    errors: ['slot_unavailable', 'outside_business_hours', 'validation_error', 'not_found', 'external_id_taken'],
  },
  {
    id: 'appointments.get', group: 'Citas', method: 'GET', path: '/appointments/{id}', scope: 'read',
    summary: 'Ver una cita', description: `Acepta ${ID}.`,
    example: { response: APPOINTMENT_EXAMPLE },
  },
  {
    id: 'appointments.update', group: 'Citas', method: 'PATCH', path: '/appointments/{id}', scope: 'write',
    summary: 'Reprogramar o actualizar una cita',
    description: 'Envía solo lo que cambia. Al mover la hora se recalcula el fin y se reprograman los recordatorios de WhatsApp. Para cancelar usa la ruta `/cancel`.',
    body: [
      { name: 'start', type: 'datetime', description: 'Nueva hora de inicio.' },
      { name: 'professional_id', type: 'string', description: ID },
      { name: 'service_id', type: 'string', description: ID },
      { name: 'status', type: 'string', description: 'scheduled, confirmed, in_progress, completed o no_show.' },
      { name: 'notes', type: 'string | null', description: 'Notas internas.' },
      { name: 'external_id', type: 'string | null', description: 'Tu id de la cita.' },
      { name: 'allow_outside_hours', type: 'boolean', description: 'Como al crear.' },
      { name: 'advance_opt_in', type: 'boolean', description: 'El paciente quiere que le avisen por WhatsApp si se libera un hueco antes para adelantar la cita. Solo con su consentimiento.' },
    ],
    example: { request: { start: '2026-12-16T16:00:00-04:00' }, response: { ...APPOINTMENT_EXAMPLE, start: '2026-12-16T16:00:00-04:00', end: '2026-12-16T16:30:00-04:00' } },
    errors: ['slot_unavailable', 'outside_business_hours', 'appointment_cancelled'],
  },
  {
    id: 'appointments.cancel', group: 'Citas', method: 'POST', path: '/appointments/{id}/cancel', scope: 'write',
    summary: 'Cancelar una cita',
    description: 'Idempotente. Si la cita es futura, el hueco se ofrece automáticamente a la lista de espera.',
    body: [{ name: 'reason', type: 'string', description: 'Motivo, se añade a las notas.' }],
    example: { request: { reason: 'Paciente llamó para cancelar' }, response: { ...APPOINTMENT_EXAMPLE, status: 'cancelled' } },
  },
  {
    id: 'patients.list', group: 'Pacientes', method: 'GET', path: '/patients', scope: 'read',
    summary: 'Buscar o listar pacientes',
    query: [
      { name: 'phone', type: 'string', description: 'Busca por teléfono (en cualquier formato).' },
      { name: 'external_id', type: 'string', description: 'Busca por tu id.' },
      { name: 'updated_since', type: 'datetime', description: 'Solo los modificados desde ese instante.' },
      ...PAGINATION,
    ],
    example: { response: list(PATIENT_EXAMPLE) },
  },
  {
    id: 'patients.create', group: 'Pacientes', method: 'POST', path: '/patients', scope: 'write',
    summary: 'Crear un paciente',
    description: 'Si el teléfono ya existe en la clínica responde 409 `patient_exists` con el id, para que lo enlaces con `PATCH`.',
    body: [
      { name: 'name', type: 'string', required: true, description: 'Nombre completo.' },
      { name: 'phone', type: 'string', required: true, description: 'Formato internacional, p. ej. +34612345678.' },
      { name: 'email', type: 'string', description: 'Correo.' },
      { name: 'external_id', type: 'string', description: 'Tu id del paciente.' },
      { name: 'assistant_notes', type: 'string', description: 'Lo que el asistente debe saber para atender mejor (preferencias, trato). Nunca diagnósticos ni datos clínicos: este texto lo lee el modelo de IA.' },
      { name: 'language', type: 'string', description: 'Idioma preferido (es, en…).' },
    ],
    example: { status: 201, request: { name: 'Pedro Matos', phone: '+18095551234', external_id: 'PAC-5521', assistant_notes: 'Prefiere citas por la mañana.' }, response: PATIENT_EXAMPLE },
    errors: ['patient_exists', 'external_id_taken'],
  },
  {
    id: 'patients.get', group: 'Pacientes', method: 'GET', path: '/patients/{id}', scope: 'read',
    summary: 'Ver un paciente', description: `Acepta ${ID}.`,
    example: { response: PATIENT_EXAMPLE },
  },
  {
    id: 'patients.update', group: 'Pacientes', method: 'PATCH', path: '/patients/{id}', scope: 'write',
    summary: 'Actualizar un paciente',
    body: [
      { name: 'name', type: 'string', description: 'Nombre.' },
      { name: 'phone', type: 'string', description: 'Teléfono.' },
      { name: 'email', type: 'string | null', description: 'Correo.' },
      { name: 'external_id', type: 'string | null', description: 'Tu id.' },
      { name: 'assistant_notes', type: 'string | null', description: 'Ver «Crear un paciente».' },
      { name: 'language', type: 'string | null', description: 'Idioma.' },
      { name: 'active', type: 'boolean', description: 'false para darlo de baja.' },
    ],
    example: { request: { external_id: 'PAC-5521' }, response: PATIENT_EXAMPLE },
    errors: ['phone_taken', 'external_id_taken'],
  },
  {
    id: 'blocks.list', group: 'Bloqueos', method: 'GET', path: '/blocks', scope: 'read',
    summary: 'Listar bloqueos de agenda',
    query: [
      { name: 'from', type: 'datetime', description: 'Bloqueos que terminan después de `from`.' },
      { name: 'to', type: 'datetime', description: 'Bloqueos que empiezan antes de `to`.' },
      { name: 'professional_id', type: 'string', description: ID },
      { name: 'updated_since', type: 'datetime', description: 'Solo los modificados desde ese instante.' },
      ...PAGINATION,
    ],
    example: { response: list(BLOCK_EXAMPLE) },
  },
  {
    id: 'blocks.create', group: 'Bloqueos', method: 'POST', path: '/blocks', scope: 'write',
    summary: 'Marcar tiempo ocupado',
    description: 'Para citas que solo existen en tu sistema, sin enviar datos del paciente. El asistente no ofrecerá ese tiempo. Con `external_id`, repetir la llamada actualiza el bloqueo en lugar de duplicarlo.',
    body: [
      { name: 'professional_id', type: 'string', required: true, description: ID },
      { name: 'start', type: 'datetime', required: true, description: 'Inicio.' },
      { name: 'end', type: 'datetime', required: true, description: 'Fin. Máximo 62 días después del inicio.' },
      { name: 'external_id', type: 'string', description: 'Tu id. Recomendado.' },
      { name: 'reason', type: 'string', description: 'Texto interno. No pongas datos del paciente.' },
    ],
    example: { status: 201, request: { professional_id: 'ext:DR-04', start: '2026-12-15T11:00:00', end: '2026-12-15T12:00:00', external_id: 'AGENDA-7781' }, response: BLOCK_EXAMPLE },
  },
  {
    id: 'blocks.get', group: 'Bloqueos', method: 'GET', path: '/blocks/{id}', scope: 'read',
    summary: 'Ver un bloqueo', description: `Acepta ${ID}.`, example: { response: BLOCK_EXAMPLE },
  },
  {
    id: 'blocks.update', group: 'Bloqueos', method: 'PATCH', path: '/blocks/{id}', scope: 'write',
    summary: 'Mover un bloqueo',
    body: [
      { name: 'start', type: 'datetime', description: 'Inicio.' },
      { name: 'end', type: 'datetime', description: 'Fin.' },
      { name: 'professional_id', type: 'string', description: ID },
      { name: 'reason', type: 'string', description: 'Texto interno.' },
    ],
    example: { request: { end: '2026-12-15T12:30:00' }, response: BLOCK_EXAMPLE },
  },
  {
    id: 'blocks.delete', group: 'Bloqueos', method: 'DELETE', path: '/blocks/{id}', scope: 'write',
    summary: 'Liberar un bloqueo', example: { response: { object: 'block', id: 'cm4blk01', deleted: true } },
  },
  {
    id: 'webhooks.list', group: 'Webhooks', method: 'GET', path: '/webhook-endpoints', scope: 'read',
    summary: 'Listar endpoints',
    example: { response: list({ object: 'webhook_endpoint', id: 'cm4wh01', url: 'https://tu-sistema.com/iaeva', events: [], description: null, status: 'active', consecutive_failures: 0, created_at: '2026-12-13T14:00:00.000Z' }) },
  },
  {
    id: 'webhooks.create', group: 'Webhooks', method: 'POST', path: '/webhook-endpoints', scope: 'write',
    summary: 'Registrar un endpoint',
    description: 'La respuesta incluye `secret`, que **solo se muestra esta vez**. Guárdalo: sirve para verificar la firma. Máximo 5 por clínica.',
    body: [
      { name: 'url', type: 'string', required: true, description: 'HTTPS y dominio público.' },
      { name: 'events', type: 'string[]', description: `Lista de eventos, \`appointment.*\`, \`patient.*\` o \`*\`. Vacía = todos.` },
      { name: 'description', type: 'string', description: 'Para reconocerlo.' },
    ],
    example: { status: 201, request: { url: 'https://tu-sistema.com/iaeva', events: ['appointment.*'] }, response: { object: 'webhook_endpoint', id: 'cm4wh01', url: 'https://tu-sistema.com/iaeva', events: ['appointment.*'], status: 'active', secret: 'whsec_9fJ2…' } },
  },
  {
    id: 'webhooks.update', group: 'Webhooks', method: 'PATCH', path: '/webhook-endpoints/{id}', scope: 'write',
    summary: 'Cambiar o reactivar un endpoint',
    description: 'Tras 50 intentos fallidos seguidos el endpoint se desactiva solo. `{"active": true}` lo reactiva.',
    body: [
      { name: 'url', type: 'string', description: 'Nueva URL.' },
      { name: 'events', type: 'string[]', description: 'Nuevos eventos.' },
      { name: 'active', type: 'boolean', description: 'Pausar o reactivar.' },
      { name: 'description', type: 'string | null', description: 'Descripción.' },
    ],
    example: { request: { active: true }, response: { object: 'webhook_endpoint', id: 'cm4wh01', status: 'active' } },
  },
  {
    id: 'webhooks.delete', group: 'Webhooks', method: 'DELETE', path: '/webhook-endpoints/{id}', scope: 'write',
    summary: 'Eliminar un endpoint', example: { response: { object: 'webhook_endpoint', id: 'cm4wh01', deleted: true } },
  },
  {
    id: 'webhooks.test', group: 'Webhooks', method: 'POST', path: '/webhook-endpoints/{id}/test', scope: 'write',
    summary: 'Enviar un evento de prueba',
    description: 'Envía un `ping` firmado al momento y devuelve lo que respondió tu servidor.',
    example: { response: { object: 'webhook_test', delivered: true, status_code: 200, error: null } },
  },
];

export const ERROR_CODES: { code: string; status: number; meaning: string }[] = [
  { code: 'unauthorized', status: 401, meaning: 'Falta la clave, no es válida o se revocó.' },
  { code: 'insufficient_scope', status: 403, meaning: 'La clave es de solo lectura y la ruta escribe.' },
  { code: 'not_found', status: 404, meaning: 'El recurso no existe en esta clínica.' },
  { code: 'invalid_json', status: 400, meaning: 'El cuerpo no es un objeto JSON.' },
  { code: 'validation_error', status: 422, meaning: 'Un campo falta o no es válido. `details.field` dice cuál.' },
  { code: 'outside_business_hours', status: 422, meaning: 'La cita cae fuera del horario configurado.' },
  { code: 'slot_unavailable', status: 409, meaning: 'El profesional ya tiene una cita o un bloqueo a esa hora.' },
  { code: 'appointment_cancelled', status: 409, meaning: 'La cita está cancelada y no se puede modificar.' },
  { code: 'external_id_taken', status: 409, meaning: 'Ese `external_id` ya lo usa otro registro.' },
  { code: 'patient_exists', status: 409, meaning: 'Ya hay un paciente con ese teléfono. `details.patient_id` lo identifica.' },
  { code: 'phone_taken', status: 409, meaning: 'Otro paciente ya tiene ese teléfono.' },
  { code: 'limit_reached', status: 409, meaning: 'Se alcanzó el máximo de endpoints de webhook.' },
  { code: 'rate_limited', status: 429, meaning: 'Más de 120 peticiones por minuto con la misma clave. Espera `Retry-After` segundos.' },
  { code: 'internal_error', status: 500, meaning: 'Fallo nuestro. Reintenta; si persiste, escríbenos con el `request_id`.' },
];

export const EVENT_DESCRIPTIONS: Record<(typeof WEBHOOK_EVENTS)[number], string> = {
  'appointment.created': 'Se creó una cita (por WhatsApp, en el panel o por la API).',
  'appointment.updated': 'Cambió el estado, el servicio, las notas, el paciente o el external_id.',
  'appointment.rescheduled': 'Cambió la hora o el profesional.',
  'appointment.cancelled': 'La cita se canceló.',
  'patient.created': 'Se registró un paciente nuevo.',
  'patient.updated': 'Cambió el nombre, teléfono, correo, notas para el asistente, external_id o estado.',
};

// ── OpenAPI 3.1 ─────────────────────────────────────────────────────────────

function fieldSchema(f: Field): Record<string, unknown> {
  const t = f.type;
  if (t.startsWith('string[]')) return { type: 'array', items: { type: 'string' }, description: f.description };
  if (t === 'integer') return { type: 'integer', description: f.description };
  if (t === 'boolean') return { type: 'boolean', description: f.description };
  if (t === 'object') return { type: 'object', description: f.description };
  if (t === 'datetime') return { type: 'string', format: 'date-time', description: f.description };
  if (t === 'YYYY-MM-DD') return { type: 'string', format: 'date', description: f.description };
  if (t.includes('null')) return { type: ['string', 'null'], description: f.description };
  return { type: 'string', description: f.description };
}

export function buildOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const e of ENDPOINTS) {
    const params: unknown[] = [];
    for (const m of e.path.matchAll(/\{(\w+)\}/g)) {
      params.push({ name: m[1], in: 'path', required: true, schema: { type: 'string' }, description: 'Id de IAEVA o `ext:<tu id>`.' });
    }
    for (const q of e.query ?? []) params.push({ name: q.name, in: 'query', required: !!q.required, schema: fieldSchema(q), description: q.description });
    for (const h of e.headers ?? []) params.push({ name: h.name, in: 'header', required: !!h.required, schema: { type: 'string' }, description: h.description });

    const op: Record<string, unknown> = {
      operationId: e.id,
      tags: [e.group],
      summary: e.summary,
      description: [e.description, `Permiso: \`${e.scope}\`.`].filter(Boolean).join('\n\n'),
      parameters: params,
      responses: {
        [String(e.example?.status ?? 200)]: {
          description: 'OK',
          content: { 'application/json': { example: e.example?.response } },
        },
        default: { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      },
    };
    if (e.body) {
      op.requestBody = {
        required: e.body.some((f) => f.required),
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: e.body.filter((f) => f.required).map((f) => f.name),
              properties: Object.fromEntries(e.body.map((f) => [f.name, fieldSchema(f)])),
            },
            ...(e.example?.request ? { example: e.example.request } : {}),
          },
        },
      };
    }
    (paths[e.path] ??= {})[e.method.toLowerCase()] = op;
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'IAEVA API',
      version: '1.0.0',
      description: 'API para que el sistema de gestión de una clínica sincronice citas, pacientes y agenda con IAEVA. Guía completa: https://app.iaeva.com/developers',
    },
    servers: [{ url: API_BASE }],
    security: [{ bearer: [] }],
    tags: [...new Set(ENDPOINTS.map((e) => e.group))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'Clave `iaeva_sk_…` creada en Ajustes → Integraciones.' } },
      schemas: {
        Error: {
          type: 'object',
          properties: {
            error: {
              type: 'object',
              properties: {
                code: { type: 'string', enum: ERROR_CODES.map((c) => c.code) },
                message: { type: 'string' },
                details: { type: 'object' },
              },
              required: ['code', 'message'],
            },
            request_id: { type: 'string' },
          },
        },
      },
    },
    webhooks: Object.fromEntries(
      Object.entries(EVENT_DESCRIPTIONS).map(([event, description]) => [
        event,
        {
          post: {
            summary: event,
            description: `${description} Cabeceras: IAEVA-Event, IAEVA-Delivery, IAEVA-Signature (t=<unix>,v1=<HMAC-SHA256 de "t.cuerpo">).`,
            requestBody: {
              content: {
                'application/json': {
                  example: {
                    id: 'd1b0c6c2-…', type: event, created_at: '2026-12-13T14:02:11.000Z', source: 'whatsapp',
                    data: { object: event.startsWith('patient') ? PATIENT_EXAMPLE : APPOINTMENT_EXAMPLE },
                  },
                },
              },
            },
            responses: { '200': { description: 'Cualquier 2xx confirma la entrega.' } },
          },
        },
      ]),
    ),
  };
}
