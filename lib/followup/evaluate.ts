/**
 * Decisión de seguimiento (T38).
 *
 * Responde a una sola pregunta: **¿se puede enviar este contacto, ahora?**
 *
 * Es una función pura a propósito. El worker la llama después de releer el estado y justo
 * antes del transporte, de modo que cada condición de parada se puede probar por separado
 * sin montar base de datos ni proveedor, y un fallo señala la regla y no el fixture.
 *
 * ## El orden de las comprobaciones importa
 *
 * Las paradas se evalúan **antes** que los tiempos. Si se mirara primero el reloj, un
 * seguimiento con el consentimiento revocado y la hora cumplida saldría como «toca ahora»
 * y dependería de que quien llama recordase comprobar la revocación después. La condición
 * más protectora va primero.
 *
 * ## Lo que no decide
 *
 * No decide si el mercado está activo —eso es `lib/compliance/gate.ts`— ni si el
 * consentimiento existe —`lib/privacy/consent.ts`—. Recibe esas respuestas ya calculadas.
 * Reimplementarlas aquí crearía una segunda fuente de verdad que se desviaría de la
 * primera en cuanto una de las dos cambiara.
 */

import type { FollowupJourney, JourneyVersion, StopReason } from './types';

export interface EnrollmentState {
  journey: FollowupJourney;
  journeyVersion: string;
  status: string;
  contactsSent: number;
  lastContactAt: Date | null;
  nextContactAt: Date | null;
  createdAt: Date;
}

/**
 * Señales externas releídas **después** de reclamar el job.
 *
 * El plan lo exige: «releer caso/cita/permiso tras reclamar el job y antes del transporte».
 * Leerlas al encolar no sirve: entre el encolado y el envío pueden pasar 48 horas, y en
 * ese tiempo el paciente puede haber reservado, respondido o retirado el permiso.
 */
export interface FollowupSignals {
  now: Date;
  /** ¿Sigue abierto el caso que originó el seguimiento? */
  caseStillOpen: boolean;
  /**
   * ¿Respondió el paciente **a este caso**?
   *
   * Específico del caso, no global del paciente. Una respuesta sobre una reprogramación no
   * puede cerrar el seguimiento de una reserva incompleta distinta: el plan lo señala como
   * error a evitar, y es el que más silenciosamente deja gestiones abandonadas.
   */
  clientRepliedToCase: boolean;
  /** Reservó una cita que resuelve el motivo del seguimiento. */
  appointmentBooked: boolean;
  /** Canceló la cita relacionada. */
  appointmentCancelled: boolean;
  /** El permiso aplicable sigue vigente (resultado de `canContact`). */
  contactAllowed: boolean;
  /** Los datos del paciente fueron borrados o anonimizados. */
  dataErased: boolean;
  /** Una persona aceptó el traspaso: el automatismo calla (T37). */
  handoffAccepted: boolean;
  /** El mercado permite operar (resultado de `evaluateMarket`). */
  marketAllowed: boolean;
  /** Estamos dentro del horario autorizado para contactar. */
  withinAllowedHours: boolean;
}

export type FollowupDecision =
  | { action: 'send'; contactNumber: number }
  | { action: 'wait'; until: Date | null; reason: 'not_due' | 'outside_hours' }
  | { action: 'stop'; reason: StopReason }
  | { action: 'skip'; reason: 'already_stopped' };

/**
 * Decide qué hacer con una inscripción.
 *
 * `stop` es terminal. `wait` vuelve a evaluarse en el siguiente ciclo. `send` autoriza un
 * contacto y dice cuál es (1.º o 2.º), que es lo que se registra junto a la versión.
 */
export function evaluateFollowup(
  state: EnrollmentState,
  version: JourneyVersion,
  signals: FollowupSignals,
): FollowupDecision {
  if (state.status !== 'active') {
    return { action: 'skip', reason: 'already_stopped' };
  }

  // ── Paradas, antes que cualquier cálculo de tiempo ────────────────────────────

  // El borrado manda sobre todo lo demás: no se contacta a quien ya no está.
  if (signals.dataErased) return { action: 'stop', reason: 'data_erased' };

  if (!signals.contactAllowed) return { action: 'stop', reason: 'consent_revoked' };

  // Respuesta al caso: el paciente ya está en conversación, insistir sobra.
  if (signals.clientRepliedToCase) return { action: 'stop', reason: 'client_replied' };

  if (signals.appointmentBooked) return { action: 'stop', reason: 'appointment_booked' };

  if (signals.appointmentCancelled) {
    // Canceló a propósito. Perseguirlo para que reserve otra vez es exactamente lo que
    // convierte un seguimiento administrativo en acoso comercial.
    return { action: 'stop', reason: 'appointment_cancelled' };
  }

  if (!signals.caseStillOpen) return { action: 'stop', reason: 'case_resolved' };

  // Una persona lo lleva: dos voces sobre lo mismo confunden y se contradicen.
  if (signals.handoffAccepted) return { action: 'stop', reason: 'handoff_accepted' };

  if (!signals.marketAllowed) return { action: 'stop', reason: 'market_blocked' };

  if (state.contactsSent >= version.maxContacts) {
    return { action: 'stop', reason: 'max_contacts_reached' };
  }

  // ── Tiempos ───────────────────────────────────────────────────────────────────

  const due = nextDueAt(state, version);

  // `null` significa que no se puede calcular cuándo toca —contactos enviados sin fecha de
  // envío—, no que no haya restricción. Interpretarlo como «adelante» enviaría un mensaje
  // sobre un estado que no se entiende, y de los dos errores posibles ése es el
  // irreversible: la espera se corrige sola en el siguiente ciclo.
  if (due === null) {
    return { action: 'wait', until: null, reason: 'not_due' };
  }

  if (due.getTime() > signals.now.getTime()) {
    return { action: 'wait', until: due, reason: 'not_due' };
  }

  // El horario se comprueba al final: un seguimiento vencido fuera de horario espera, no
  // se cancela. Cancelarlo perdería la gestión por haber llegado la hora de noche.
  if (!signals.withinAllowedHours) {
    return { action: 'wait', until: null, reason: 'outside_hours' };
  }

  return { action: 'send', contactNumber: state.contactsSent + 1 };
}

/**
 * Cuándo toca el próximo contacto.
 *
 * El primero cuenta desde la inscripción; los siguientes, desde el último envío. Así el
 * mínimo de 48 horas se mide entre mensajes recibidos, que es lo que percibe el paciente,
 * y no entre eventos internos.
 */
export function nextDueAt(
  state: EnrollmentState,
  version: JourneyVersion,
): Date | null {
  if (state.contactsSent === 0) {
    return new Date(state.createdAt.getTime() + version.firstDelayHours * 3_600_000);
  }

  if (!state.lastContactAt) {
    // Contactos enviados pero sin fecha: estado incoherente. Se espera en vez de enviar,
    // porque enviar sería el error irreversible de los dos.
    return null;
  }

  return new Date(state.lastContactAt.getTime() + version.minHoursBetween * 3_600_000);
}

/**
 * ¿Puede este contacto salir según el mínimo de separación?
 *
 * Comprobación redundante con `evaluateFollowup`, a propósito: el worker la aplica justo
 * antes del transporte, después de releer. Duplicar la regla más protectora es barato;
 * saltársela una vez le cuesta al paciente un mensaje de más.
 */
export function respectsMinimumGap(
  lastContactAt: Date | null,
  version: JourneyVersion,
  now: Date,
): boolean {
  if (!lastContactAt) return true;
  const elapsedHours = (now.getTime() - lastContactAt.getTime()) / 3_600_000;
  return elapsedHours >= version.minHoursBetween;
}
