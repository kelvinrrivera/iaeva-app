/**
 * Seguimientos administrativos: tipos y versiones (T38).
 *
 * Tres recorridos acotados, y **solo tres**. El plan es explícito: «no construir un editor
 * visual de flujos general en esta entrega». Un motor genérico de campañas es otro
 * producto, con otro perfil de riesgo: en cuanto se puede componer cualquier secuencia,
 * alguien compone una que contacta a un paciente cinco veces por algo que ya resolvió.
 *
 * ## Por qué todo va versionado
 *
 * El plan exige «versionar recorrido, textos y tiempos». La razón es de auditoría: cuando
 * alguien pregunta «¿por qué recibí este mensaje el martes?», la respuesta tiene que ser
 * reconstruible. Si los textos y los tiempos se editan en sitio, el registro dice qué se
 * envió pero no bajo qué reglas, y no hay forma de saber si el sistema se comportó como
 * debía en ese momento.
 *
 * ## Los límites son defaults de staging
 *
 * Máximo dos contactos por caso, separados al menos 48 horas, dentro del horario
 * autorizado. El plan los fija como defaults de staging «ajuste por mercado revisado antes
 * de activar»: no son un mínimo legal de ninguna jurisdicción, y no se presentan como tal.
 * Son conservadores a propósito, porque el coste de equivocarse por exceso lo paga el
 * paciente.
 */

/** Los tres recorridos. La unión cerrada es deliberada: no hay un cuarto sin código. */
export type FollowupJourney =
  | 'booking_incomplete'    // empezó a reservar y no terminó
  | 'reschedule_pending'    // pidió cambiar y no cerró la nueva hora
  | 'no_show_followup';     // no acudió a una cita registrada

export type FollowupStatus =
  | 'active'
  | 'completed'    // se contactó lo previsto sin respuesta
  | 'stopped'      // se detuvo por una señal del paciente
  | 'failed';      // error definitivo; abre tarea humana

/** Por qué se detuvo. Se guarda para poder explicar el comportamiento después. */
export type StopReason =
  | 'client_replied'
  | 'appointment_booked'
  | 'appointment_cancelled'
  | 'consent_revoked'
  | 'case_resolved'
  | 'data_erased'
  | 'max_contacts_reached'
  | 'handoff_accepted'       // lo lleva una persona: el automatismo calla
  | 'market_blocked';

/**
 * Reglas de un recorrido, congeladas por versión.
 *
 * Cambiar un tiempo o un texto obliga a publicar una versión nueva, no a editar esta.
 */
export interface JourneyVersion {
  journey: FollowupJourney;
  /** Identificador de versión. Aparece en cada envío registrado. */
  version: string;
  /** Cuántos contactos como máximo, en total, por caso. */
  maxContacts: number;
  /** Horas mínimas entre contactos. */
  minHoursBetween: number;
  /** Horas desde el disparo hasta el primer contacto. */
  firstDelayHours: number;
  /**
   * Finalidad a efectos de consentimiento.
   *
   * `service` en los tres: son la ejecución de lo que el paciente pidió. El plan lo
   * subraya —«no convertir una solicitud de cita en permiso de marketing»— y es la
   * confusión que más fácilmente convierte un recordatorio en publicidad no solicitada.
   */
  purpose: 'service';
  /** Clave de plantilla aprobada, para fuera de la ventana de 24h. */
  templateKey: string;
}

/**
 * Catálogo vigente.
 *
 * Los tiempos respetan el mínimo de 48h entre contactos aunque el primer contacto llegue
 * antes: `firstDelayHours` cuenta desde el disparo, `minHoursBetween` entre envíos.
 */
export const JOURNEY_VERSIONS: Readonly<Record<FollowupJourney, JourneyVersion>> = {
  booking_incomplete: {
    journey: 'booking_incomplete',
    version: '2026-09-22.1',
    maxContacts: 2,
    minHoursBetween: 48,
    // Dos horas: suficiente para que no parezca que se le vigila en tiempo real, y poco
    // para que aún recuerde que empezó a reservar.
    firstDelayHours: 2,
    purpose: 'service',
    templateKey: 'followup_booking_incomplete',
  },
  reschedule_pending: {
    journey: 'reschedule_pending',
    version: '2026-09-22.1',
    maxContacts: 2,
    minHoursBetween: 48,
    firstDelayHours: 4,
    purpose: 'service',
    templateKey: 'followup_reschedule_pending',
  },
  no_show_followup: {
    journey: 'no_show_followup',
    version: '2026-09-22.1',
    maxContacts: 2,
    minHoursBetween: 48,
    // Un día después. Contactar a las dos horas de una ausencia se lee como reproche.
    firstDelayHours: 24,
    purpose: 'service',
    templateKey: 'followup_no_show',
  },
} as const;

export function getJourneyVersion(journey: FollowupJourney): JourneyVersion {
  return JOURNEY_VERSIONS[journey];
}

/** Los defaults de staging que ningún recorrido puede superar. */
export const STAGING_LIMITS = {
  maxContacts: 2,
  minHoursBetween: 48,
} as const;

/**
 * Comprueba que una versión respeta los límites de staging.
 *
 * Se ejecuta como test, no solo como documentación: un recorrido nuevo que se pasara de
 * la raya debe romper la suite, no descubrirse en producción.
 */
export function violatesStagingLimits(v: JourneyVersion): string[] {
  const problems: string[] = [];
  if (v.maxContacts > STAGING_LIMITS.maxContacts) {
    problems.push(`maxContacts ${v.maxContacts} > ${STAGING_LIMITS.maxContacts}`);
  }
  if (v.minHoursBetween < STAGING_LIMITS.minHoursBetween) {
    problems.push(`minHoursBetween ${v.minHoursBetween} < ${STAGING_LIMITS.minHoursBetween}`);
  }
  return problems;
}
