/**
 * Redacción de datos personales para registros (T06).
 *
 * El plan lo exige literalmente: «Quitar transcripciones, teléfonos, correos, cuerpos de
 * mensajes y tokens de logs».
 *
 * Por qué importa aquí en particular: IAEVA recibe **notas de voz de pacientes**. Una nota
 * a una clínica suele explicar el motivo de consulta, así que su transcripción es un dato
 * de salud. Un log no es un lugar neutro: se envía a Sentry, se retiene y lo leen personas
 * de soporte que no tienen por qué acceder a contenido clínico.
 *
 * Criterio de diseño: los logs deben seguir sirviendo para diagnosticar. Por eso se
 * conservan los campos operativos (`shopId`, `modelId`, identificadores internos) y se
 * redacta solo lo que identifica a una persona o revela lo que dijo. De los teléfonos se
 * mantienen los últimos dígitos, que permiten correlacionar una incidencia sin exponer el
 * número.
 */

/** Claves cuyo valor es contenido de la persona: se sustituye por su longitud. */
const TEXT_KEYS = new Set([
  'transcript', 'transcription', 'body', 'message', 'text', 'content',
  'caption', 'note', 'notes', 'prompt', 'reply', 'answer',
]);

/** Claves que contienen un número de teléfono. */
const PHONE_KEYS = new Set([
  'phone', 'phonenumber', 'clientwhatsapp', 'whatsapp', 'whatsappnumber',
  'to', 'from', 'recipient', 'ownernotificationphone',
]);

/** Claves que contienen credenciales: nunca se muestran, ni parcialmente. */
const SECRET_PATTERN = /(token|secret|password|apikey|api_key|credential|authorization|signature)/i;

/** Claves con datos directos de identidad. */
const EMAIL_KEYS = new Set(['email', 'mail', 'useremail']);

/**
 * Enmascara un teléfono dejando los últimos 4 dígitos.
 *
 * Suficiente para correlacionar dos registros de la misma conversación; insuficiente para
 * reconstruir el número.
 */
export function redactPhone(value: string | null | undefined): string {
  if (!value) return '***';
  const digits = value.replace(/\D/g, '');
  if (digits.length < 4) return '***';
  return `***${digits.slice(-4)}`;
}

/**
 * Sustituye un texto por su longitud.
 *
 * Deliberadamente **no** se conserva un prefijo: 100 caracteres de una nota de voz a una
 * clínica ya revelan el motivo de consulta, que era justamente el defecto corregido.
 */
export function redactText(value: string | null | undefined): string {
  if (!value) return '[vacío]';
  return `[texto redactado, ${value.length} caracteres]`;
}

/** Enmascara un correo conservando solo el dominio. */
export function redactEmail(value: string | null | undefined): string {
  if (!value) return '***';
  const at = value.lastIndexOf('@');
  if (at < 1) return '***';
  return `***${value.slice(at)}`;
}

/**
 * Recorre un valor y redacta las claves sensibles, conservando las operativas.
 *
 * Pensado para envolver el objeto de contexto de un log:
 *
 * ```ts
 * console.log('[agent] Starting LLM call', redactForLog({ shopId, phoneNumber, modelId }));
 * ```
 */
export function redactForLog(value: unknown, depth = 0): unknown {
  // Límite de profundidad: un objeto cíclico o muy anidado no debe colgar el proceso.
  if (depth > 6) return '[profundidad máxima]';

  if (value === null || typeof value !== 'object') return value;

  if (Array.isArray(value)) return value.map((v) => redactForLog(v, depth + 1));

  const out: Record<string, unknown> = {};

  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    const lower = key.toLowerCase();

    if (SECRET_PATTERN.test(key)) {
      out[key] = '[redactado]';
    } else if (PHONE_KEYS.has(lower)) {
      out[key] = redactPhone(typeof val === 'string' ? val : null);
    } else if (EMAIL_KEYS.has(lower)) {
      out[key] = redactEmail(typeof val === 'string' ? val : null);
    } else if (TEXT_KEYS.has(lower)) {
      out[key] = redactText(typeof val === 'string' ? val : null);
    } else {
      out[key] = redactForLog(val, depth + 1);
    }
  }

  return out;
}
