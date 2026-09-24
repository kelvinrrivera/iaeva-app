/**
 * Validación de alcance de tenant para la consulta de huecos (T05, DEF-005).
 *
 * `GET /api/availability/slots` está autenticada, pero no usaba el shop de la sesión para
 * acotar nada: aceptaba `professionalId` del cliente, buscaba el servicio por id sin
 * filtrar y resolvía el horario con `db.shop.findFirst()`, es decir, con una clínica
 * arbitraria de toda la base.
 *
 * Esta función concentra la comprobación para que sea verificable sin levantar HTTP.
 */

export interface SlotsScopeInput {
  /** Shop de la sesión. Puede ser null desde T04-b si falta elegir clínica activa. */
  shopId: string | null;
  professional: { id: string; shopId: string } | null;
  service: { id: string; shopId: string } | null;
}

export type SlotsScopeResult =
  | { ok: true }
  | { ok: false; code: 'NO_TENANT' | 'NOT_FOUND' };

/**
 * Comprueba que profesional y servicio pertenezcan al shop de la sesión.
 *
 * Devuelve el mismo `NOT_FOUND` tanto si el recurso no existe como si es de otro tenant:
 * distinguirlos permitiría sondear qué identificadores existen en otras clínicas.
 */
export function assertSlotsScope(input: SlotsScopeInput): SlotsScopeResult {
  const { shopId, professional, service } = input;

  // Sin tenant resuelto no hay nada que acotar. Falla cerrado.
  if (!shopId) return { ok: false, code: 'NO_TENANT' };

  if (!professional || professional.shopId !== shopId) {
    return { ok: false, code: 'NOT_FOUND' };
  }

  if (!service || service.shopId !== shopId) {
    return { ok: false, code: 'NOT_FOUND' };
  }

  return { ok: true };
}
