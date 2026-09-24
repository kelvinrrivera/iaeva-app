/**
 * Saneado de eventos antes de enviarlos a Sentry (T20 / D-06).
 *
 * Sentry estaba configurado sin `beforeSend`: cualquier excepción viajaba entera a un
 * tercero. Es la fuga más silenciosa del sistema porque **nadie decide enviarla** —se envía
 * sola cuando algo falla— y justo entonces el contexto es más rico: el cuerpo del webhook
 * con el mensaje del paciente, el teléfono en la consulta que reventó, el token en la
 * cabecera de la petición.
 *
 * Y falla más a menudo en producción que en desarrollo, así que el volcado real tiene más
 * datos reales.
 *
 * ## Qué hace
 *
 * Reescribe el evento antes de que salga: cuerpos de petición, cabeceras sensibles,
 * cadenas de consulta, datos extra y mensajes.
 *
 * ## Por qué no basta con «no registrar datos sensibles»
 *
 * Porque nadie los registra a propósito. Llegan como contexto automático de una excepción
 * que ocurre tres capas más abajo. La única defensa que funciona es una que actúa en la
 * salida, sin depender de que quien escribió el `catch` se acordara.
 */

import { redactText } from '@/lib/privacy/redaction';

/**
 * Teléfonos en cualquier formato, dentro de un texto libre.
 *
 * `redactForLog` redacta por **nombre de clave** (`phoneNumber`, `email`…), que sirve para
 * un objeto de log que nosotros construimos. Aquí no vale: el cuerpo de un webhook usa las
 * claves del proveedor —`from`, `body`, `profile.name`— y ninguna coincide. Así que se
 * redacta por **contenido**, que es lo único que no depende de cómo llame cada tercero a
 * sus campos.
 */
const PHONE_IN_TEXT = /\+?\d[\d\s().-]{7,}\d/g;

/** Correos dentro de un texto libre. */
const EMAIL_IN_TEXT = /[\w.+-]+@[\w-]+\.[\w.-]+/g;

/**
 * Redacta identificadores dentro de una cadena, conserve o no otras palabras.
 *
 * Se aplica siempre, incluso a textos cortos: «+18095551234» son 12 caracteres y ya
 * identifica a una persona.
 */
function scrubString(value: string): string {
  return value
    .replace(PHONE_IN_TEXT, '[teléfono]')
    .replace(EMAIL_IN_TEXT, '[correo]');
}

/**
 * Claves cuyo valor es texto libre del paciente.
 *
 * El contenido de un mensaje no tiene patrón reconocible —«me duele el pecho» es texto
 * normal—, así que la única defensa es redactarlo entero por la clave que lo contiene.
 */
const FREE_TEXT_KEYS = /^(body|text|message|content|caption|name|profile|notes?|comment)$/i;

/**
 * Cabeceras que nunca salen, ni redactadas.
 *
 * Un token parcialmente visible sigue siendo un token para quien tiene el resto; y su
 * longitud y prefijo ya dicen de qué proveedor es.
 */
const DROPPED_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-hub-signature',
  'x-hub-signature-256',
  'x-iaeva-shop-id',
  'proxy-authorization',
]);

/** Claves cuyo valor se elimina siempre, esté donde esté. */
const DROPPED_KEYS = /token|secret|password|apikey|api_key|authorization|signature|credential/i;

interface SentryLikeEvent {
  request?: {
    data?: unknown;
    headers?: Record<string, string>;
    query_string?: unknown;
    cookies?: unknown;
    url?: string;
  };
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  user?: Record<string, unknown>;
  message?: string;
  breadcrumbs?: Array<{ message?: string; data?: unknown }>;
  exception?: {
    values?: Array<{ value?: string }>;
  };
}

/** Elimina claves sensibles de un objeto plano, recursivamente. */
function stripSensitiveKeys(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[profundidad máxima]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') return scrubString(value);
  if (typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    return value.map((v) => stripSensitiveKeys(v, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (DROPPED_KEYS.test(k)) {
      out[k] = '[eliminado]';
      continue;
    }

    // Texto libre del paciente: se redacta entero, porque «me duele el pecho» no tiene
    // ningún patrón que reconocer.
    if (FREE_TEXT_KEYS.test(k)) {
      out[k] = typeof v === 'string'
        ? redactText(v)
        : stripSensitiveKeys(v, depth + 1);
      continue;
    }

    out[k] = stripSensitiveKeys(v, depth + 1);
  }

  return out;
}

/**
 * Sanea un evento de Sentry.
 *
 * Devuelve el evento modificado, o `null` para descartarlo por completo. Se exporta aparte
 * de la configuración para poder probarlo: una función de saneado sin pruebas es una
 * promesa, no un control.
 */
export function scrubSentryEvent<T extends SentryLikeEvent>(event: T): T | null {
  if (!event) return event;

  // ── Petición ────────────────────────────────────────────────────────────────
  if (event.request) {
    // El cuerpo es lo más peligroso: en el webhook de WhatsApp contiene el mensaje del
    // paciente literal.
    if (event.request.data !== undefined) {
      event.request.data = stripSensitiveKeys(event.request.data);
    }

    if (event.request.headers) {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(event.request.headers)) {
        if (DROPPED_HEADERS.has(k.toLowerCase())) {
          headers[k] = '[eliminado]';
          continue;
        }
        // Las inofensivas se conservan legibles —un informe inútil acaba desactivado—
        // pero se les quitan identificadores por si acaso.
        headers[k] = scrubString(v);
      }
      event.request.headers = headers;
    }

    // Las cookies llevan la sesión entera.
    if (event.request.cookies) event.request.cookies = '[eliminado]';

    if (event.request.query_string !== undefined) {
      event.request.query_string = stripSensitiveKeys(event.request.query_string);
    }

    // La URL puede llevar un token de feed ICS o un código de confirmación.
    if (event.request.url) {
      event.request.url = event.request.url.split('?')[0];
    }
  }

  // ── Contexto adicional ──────────────────────────────────────────────────────
  if (event.extra) {
    event.extra = stripSensitiveKeys(event.extra) as Record<string, unknown>;
  }

  if (event.contexts) {
    event.contexts = stripSensitiveKeys(event.contexts) as Record<string, unknown>;
  }

  // ── Usuario ─────────────────────────────────────────────────────────────────
  //
  // Se conserva el id —hace falta para correlacionar incidencias— y se descarta todo lo
  // demás. Un correo o un teléfono aquí identifica a una persona en un sistema de terceros
  // que retiene por su cuenta.
  if (event.user) {
    event.user = { id: typeof event.user.id === 'string' ? event.user.id : undefined };
  }

  // ── Textos ──────────────────────────────────────────────────────────────────
  // Se redactan los identificadores en vez de sustituir el texto entero: el mensaje de
  // error es lo único que dice qué falló, y «[texto redactado]» no se puede diagnosticar.
  if (event.message) event.message = scrubString(event.message);

  if (event.exception?.values) {
    for (const v of event.exception.values) {
      if (v.value) v.value = scrubString(v.value);
    }
  }

  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map((b) => ({
      ...b,
      message: b.message ? scrubString(b.message) : b.message,
      data: b.data !== undefined ? stripSensitiveKeys(b.data) : b.data,
    }));
  }

  return event;
}
