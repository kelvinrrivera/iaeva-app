/**
 * Ventana de servicio de WhatsApp y selección de plantilla (T16).
 *
 * Meta permite enviar **texto libre** solo dentro de las 24 horas siguientes al último
 * mensaje del paciente. Fuera de esa ventana, únicamente plantillas aprobadas de antemano.
 * No es una recomendación: fuera de plazo, un texto libre se rechaza — o, peor, se acepta
 * y cuenta como marketing no solicitado.
 *
 * ## Por qué esto no vivía en el transporte
 *
 * Hasta ahora el despachador de la outbox enviaba `payload.text` sin mirar nada. Con un
 * mensaje encolado hace 48 horas —el caso normal de un seguimiento— eso es precisamente
 * un envío fuera de ventana. El módulo decide **antes** de hablar con el proveedor, para
 * que la decisión sea inspeccionable y comprobable sin red.
 *
 * ## La regla que el plan fija
 *
 * «Fuera de ventana permitida, usar plantilla aprobada; **si falta, bloquear y alertar**».
 * Bloquear, no improvisar: enviar un texto libre porque no hay plantilla convertiría un
 * problema de configuración en un mensaje rechazado por Meta, o en una infracción de
 * política que arriesga el número de la clínica.
 *
 * ## Lo que no decide
 *
 * No redacta. La plantilla la escribe una persona y la aprueba Meta; aquí solo se elige
 * cuál corresponde y se comprueba que esté aprobada en el idioma que toca.
 */

/** Duración de la ventana de servicio. La fija Meta, no nosotros. */
export const SERVICE_WINDOW_HOURS = 24;

export interface TemplateCandidate {
  name: string;
  language: string;
  /** DRAFT | PENDING | APPROVED | REJECTED | PAUSED | DEPRECATED */
  status: string;
  purpose: string | null;
  category: string;
}

export interface WindowContext {
  now: Date;
  /**
   * Último mensaje **del paciente**. Un mensaje nuestro no abre la ventana: es su
   * respuesta la que autoriza, y confundirlo abriría una ventana que Meta no reconoce.
   */
  lastInboundAt: Date | null;
}

export type SendDecision =
  /** Dentro de ventana: se puede enviar el texto tal cual. */
  | { mode: 'free_text' }
  /** Fuera de ventana, con plantilla aprobada disponible. */
  | { mode: 'template'; templateName: string; language: string }
  /** Fuera de ventana y sin plantilla utilizable. No se envía. */
  | { mode: 'blocked'; reason: BlockReason; detail: string };

export type BlockReason =
  | 'no_template_for_purpose'
  | 'template_not_approved'
  | 'template_language_missing';

/**
 * ¿Estamos dentro de la ventana de servicio?
 *
 * `null` en `lastInboundAt` significa que el paciente nunca escribió, que **no** es lo
 * mismo que una ventana recién abierta: sin mensaje suyo no hay ventana en absoluto.
 */
export function isWithinServiceWindow(ctx: WindowContext): boolean {
  if (!ctx.lastInboundAt) return false;

  const elapsedHours =
    (ctx.now.getTime() - ctx.lastInboundAt.getTime()) / 3_600_000;

  // Exactamente 24 horas ya está fuera: el límite es de Meta y redondear a nuestro favor
  // produce rechazos intermitentes difíciles de diagnosticar.
  return elapsedHours < SERVICE_WINDOW_HOURS && elapsedHours >= 0;
}

/**
 * Decide cómo enviar un mensaje.
 *
 * Función pura: recibe las plantillas ya leídas. Así la política se prueba sin base de
 * datos y un fallo señala la regla, no el fixture.
 */
export function decideSendMode(
  ctx: WindowContext,
  requirement: { purpose: string; language: string },
  templates: TemplateCandidate[],
): SendDecision {
  if (isWithinServiceWindow(ctx)) {
    return { mode: 'free_text' };
  }

  const forPurpose = templates.filter((t) => t.purpose === requirement.purpose);

  if (forPurpose.length === 0) {
    return {
      mode: 'blocked',
      reason: 'no_template_for_purpose',
      detail: `No hay plantilla registrada para la finalidad "${requirement.purpose}".`,
    };
  }

  // El idioma debe coincidir. Enviar una plantilla aprobada en otro idioma es peor que no
  // enviar: el paciente recibe un mensaje que no entiende, de una clínica de salud.
  const inLanguage = forPurpose.filter(
    (t) => normaliseLanguage(t.language) === normaliseLanguage(requirement.language),
  );

  if (inLanguage.length === 0) {
    return {
      mode: 'blocked',
      reason: 'template_language_missing',
      detail:
        `Hay plantilla para "${requirement.purpose}" pero no en "${requirement.language}".`,
    };
  }

  const approved = inLanguage.find((t) => t.status === 'APPROVED');

  if (!approved) {
    // Pendiente, rechazada o pausada. Ninguna de las tres autoriza un envío, y usar una
    // pausada es lo que hace que Meta suspenda el número.
    const estados = [...new Set(inLanguage.map((t) => t.status))].join(', ');
    return {
      mode: 'blocked',
      reason: 'template_not_approved',
      detail:
        `La plantilla de "${requirement.purpose}" no está aprobada (estado: ${estados}).`,
    };
  }

  return {
    mode: 'template',
    templateName: approved.name,
    language: approved.language,
  };
}

/**
 * Normaliza un código de idioma para comparar.
 *
 * Meta usa `es`, `es_ES`, `es_MX`… y nuestro catálogo puede guardar `es-ES`. Comparar sin
 * normalizar bloquearía envíos por una diferencia de guion, que es un fallo que parece un
 * problema de plantillas y no lo es.
 */
export function normaliseLanguage(code: string): string {
  return code.trim().toLowerCase().replace('-', '_');
}

/**
 * ¿Esta decisión merece una alerta para el equipo?
 *
 * El plan pide «bloquear **y alertar**». Un bloqueo silencioso deja al paciente sin
 * respuesta y a la clínica sin saber por qué: desde fuera se parece demasiado a que el
 * sistema funciona.
 */
export function requiresOperatorAlert(decision: SendDecision): boolean {
  return decision.mode === 'blocked';
}
