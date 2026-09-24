/**
 * Traducción de errores de reserva a resultados de negocio (T10, cierre de DEF-001).
 *
 * La migración `20260920000000_appointment_no_overlap` añadió una restricción de exclusión
 * que impide dos citas solapadas para el mismo profesional. Eso resuelve la corrupción de
 * datos, pero deja un problema de interfaz: las peticiones que pierden la carrera reciben
 * un error de PostgreSQL que el `catch` genérico de las rutas convierte en **HTTP 500**.
 *
 * Un 500 es la respuesta equivocada. El sistema no se rompió: el hueco se ocupó primero.
 * Además, un cliente que ve 500 puede reintentar creyendo que fue un fallo transitorio,
 * mientras que un 409 le indica que debe elegir otro horario.
 *
 * Este módulo es deliberadamente conservador: **solo** traduce lo que reconoce como un
 * solape. Cualquier otro error devuelve `null` y sigue su camino hasta el 500, porque
 * convertir fallos desconocidos en 409 escondería problemas reales.
 */

/** Código de negocio estable, tal como lo define `BookingResult` en 01-ESPECIFICACION §5. */
export const SLOT_TAKEN = 'SLOT_TAKEN' as const;

/** Nombre de la restricción creada por la migración. */
const OVERLAP_CONSTRAINT = 'appointment_no_overlap';

/** SQLSTATE de PostgreSQL para violación de restricción de exclusión. */
const SQLSTATE_EXCLUSION_VIOLATION = '23P01';

/** Extrae un mensaje y un código de forma segura desde un valor desconocido. */
function describe(error: unknown): { message: string; code: string } {
  if (!error || typeof error !== 'object') return { message: '', code: '' };
  const e = error as { message?: unknown; code?: unknown };
  return {
    message: typeof e.message === 'string' ? e.message : '',
    code: typeof e.code === 'string' ? e.code : '',
  };
}

/**
 * ¿Este error es una violación de la restricción de solape de citas?
 *
 * Se comprueban tres señales porque el error llega por distintas capas (Prisma envuelve
 * los errores de base de datos y no siempre conserva el SQLSTATE):
 *
 *  1. SQLSTATE `23P01`, cuando el driver lo propaga.
 *  2. El nombre de la restricción en el mensaje: la señal más específica.
 *  3. El texto genérico de PostgreSQL sobre restricciones de exclusión.
 *
 * Nunca lanza: acepta cualquier valor, incluido `null`.
 */
export function isSlotOverlapError(error: unknown): boolean {
  const { message, code } = describe(error);

  if (code === SQLSTATE_EXCLUSION_VIOLATION) return true;

  const lower = message.toLowerCase();
  if (lower.includes(OVERLAP_CONSTRAINT)) return true;
  if (lower.includes('exclusion constraint')) return true;

  return false;
}

export interface BookingErrorResponse {
  status: number;
  body: { error: string; code: string; details: string };
}

/**
 * Convierte un error de reserva en una respuesta HTTP, o `null` si no lo reconoce.
 *
 * El mensaje va dirigido a una persona: no expone el nombre de la restricción ni
 * terminología de base de datos, y dice qué hacer a continuación.
 *
 * Uso previsto en una ruta:
 *
 * ```ts
 * } catch (error) {
 *   const conflict = toBookingErrorResponse(error);
 *   if (conflict) return NextResponse.json(conflict.body, { status: conflict.status });
 *   // …error genuino: 500 como antes
 * }
 * ```
 */
export function toBookingErrorResponse(error: unknown): BookingErrorResponse | null {
  if (!isSlotOverlapError(error)) return null;

  return {
    status: 409,
    body: {
      error: 'Time slot no longer available',
      code: SLOT_TAKEN,
      details: 'Este horario acaba de ser reservado. Por favor selecciona otro.',
    },
  };
}

/** SQLSTATE de interbloqueo. PostgreSQL aborta una de las transacciones implicadas. */
const SQLSTATE_DEADLOCK = '40P01';

/** SQLSTATE de fallo de serialización, por si algún día se sube el nivel de aislamiento. */
const SQLSTATE_SERIALIZATION_FAILURE = '40001';

/**
 * ¿Es un error transitorio que merece reintento? (DEF-034)
 *
 * Un interbloqueo **no es un fallo de negocio ni un incidente**: es el resultado normal de
 * dos transacciones que tomaron los mismos recursos en distinto orden. PostgreSQL mata a
 * una y la otra progresa; reintentar la muerta casi siempre funciona a la primera.
 *
 * Distinguirlo importa porque el destino es distinto: un solape devuelve `SLOT_TAKEN` —el
 * hueco está ocupado, dilo—, un deadlock **se reintenta** y solo si persiste se propaga.
 * Sin esta distinción, dos personas reservando a la vez producían un error 500 para una de
 * ellas, cuando el hueco podía estar perfectamente libre.
 */
export function isTransientConcurrencyError(error: unknown): boolean {
  const { message, code } = describe(error);

  if (code === SQLSTATE_DEADLOCK || code === SQLSTATE_SERIALIZATION_FAILURE) return true;

  const lower = message.toLowerCase();
  return lower.includes('deadlock detected') || lower.includes('could not serialize');
}
