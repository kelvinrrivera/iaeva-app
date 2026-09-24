/**
 * Procedencia de las acciones del paciente (T22, AI-01).
 *
 * El defecto que corrige: `run.ts` detectaba la elección de servicio con una expresión
 * regular **sobre el texto del mensaje**:
 *
 *     const m = message.match(/\[ACCIÓN DEL CLIENTE\][^]*serviceId=([\w-]+)/);
 *     if (m) { scratch.serviceConfirmedByClient = true; }
 *
 * Su comentario decía: «The LLM cannot set this flag — that's the whole point». Era cierto
 * para el modelo, pero **el paciente sí podía**: bastaba escribir ese texto en WhatsApp
 * para marcar como confirmado un servicio que nunca eligió — incluido un `serviceId` de
 * otra clínica.
 *
 * La diferencia real está en **el origen del evento**, no en su contenido. El adaptador de
 * Meta sabe si recibió un `interactive.button_reply` —que la plataforma garantiza— o un
 * `text` que el paciente escribió. Esa distinción debe llegar intacta hasta aquí en vez de
 * aplanarse en una cadena.
 *
 * Regla: **solo un evento `button` produce una acción verificada.** Texto y transcripción
 * de audio son entrada del paciente; nunca autorizan nada por sí mismos.
 */

/** Evento de entrada, tal como lo clasifica el adaptador del proveedor. */
export type InboundEvent =
  | { kind: 'text'; text: string }
  | { kind: 'audio_transcript'; text: string }
  | { kind: 'button'; payloadId: string; title: string };

export type VerifiedActionType =
  | 'service_selected'
  | 'professional_selected'
  | 'slot_selected'
  | 'booking_confirmed'
  | 'booking_cancelled'
  | 'booking_change_time'
  | 'appointment_cancel'
  | 'appointment_reschedule';

export interface VerifiedAction {
  type: VerifiedActionType;
  /** Identificador o valor asociado. Sale del payload, nunca del título mostrado. */
  value: string;
}

/** Prefijos de payload que emite la aplicación al construir los botones. */
const PREFIX_MAP: Array<[string, VerifiedActionType]> = [
  ['service:', 'service_selected'],
  ['professional:', 'professional_selected'],
  ['slot:', 'slot_selected'],
  ['appt:cancel:', 'appointment_cancel'],
  ['appt:reschedule:', 'appointment_reschedule'],
];

const EXACT_MAP: Record<string, VerifiedActionType> = {
  'confirm:yes': 'booking_confirmed',
  'confirm:no': 'booking_cancelled',
  'confirm:change': 'booking_change_time',
};

/**
 * Convierte un evento en una acción verificada, o `null`.
 *
 * `null` significa «esto no autoriza nada». El llamador debe tratarlo como entrada
 * conversacional normal, no como una elección del paciente.
 *
 * El valor se toma del `payloadId`, que construye la aplicación y devuelve la plataforma,
 * nunca del `title`, que es texto visible y podría manipularse en algunos clientes.
 */
export function parseVerifiedAction(event: InboundEvent): VerifiedAction | null {
  if (!event || typeof event !== 'object') return null;

  // Texto y audio son entrada del paciente. Aunque imiten el formato interno, no son una
  // interacción garantizada por la plataforma: ese era exactamente el defecto.
  if (event.kind !== 'button') return null;

  const payloadId = typeof event.payloadId === 'string' ? event.payloadId.trim() : '';
  if (!payloadId) return null;

  const exact = EXACT_MAP[payloadId];
  if (exact) return { type: exact, value: payloadId };

  for (const [prefix, type] of PREFIX_MAP) {
    if (payloadId.startsWith(prefix)) {
      const value = payloadId.slice(prefix.length).trim();
      if (!value) return null;
      return { type, value };
    }
  }

  // Payload no reconocido: no se interpreta como «algo parecido».
  return null;
}

/**
 * ¿Este evento puede marcar un servicio como confirmado por el paciente?
 *
 * Atajo para el punto donde estaba el defecto. Sigue exigiendo un evento de botón.
 */
export function confirmsServiceSelection(event: InboundEvent): string | null {
  const action = parseVerifiedAction(event);
  return action?.type === 'service_selected' ? action.value : null;
}
