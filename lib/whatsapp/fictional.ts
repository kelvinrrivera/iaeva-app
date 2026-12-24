/**
 * Pacientes de demostración.
 *
 * Los números norteamericanos y dominicanos 555-0100 a 555-0199 están reservados para
 * ficción: no son de nadie. Los pacientes inventados de la clínica de demostración los usan,
 * y aquí se garantiza que un envío hacia ellos nunca sale hacia Meta ni Twilio. Se da por
 * enviado para que en una demo se pueda contestar desde la bandeja con normalidad.
 */

import { randomUUID } from 'node:crypto';

export const isFictionalNumber = (phone: string | null | undefined): boolean =>
  /^1[2-9]\d{2}55501\d{2}$/.test((phone ?? '').replace(/\D/g, ''));

type Listener = (to: string, payload: unknown) => void;
let listener: Listener | null = null;
/** El simulador escucha lo que el asistente habría enviado. */
export const onFictionalSend = (fn: Listener | null) => { listener = fn; };

export function fictionalSend(to: string, payload: unknown): { success: true; messageId: string } | null {
  if (!isFictionalNumber(to)) return null;
  listener?.(to.replace(/\D/g, ''), payload);
  return { success: true, messageId: `demo.${randomUUID()}` };
}
