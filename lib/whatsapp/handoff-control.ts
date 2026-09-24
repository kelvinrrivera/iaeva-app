/**
 * Continuidad del traspaso humano (T23, AI-04).
 *
 * El defecto que corrige: `shouldBotRespond` cedía el control en cuanto `botResumesAt`
 * vencía, sin mirar si había alguien atendiendo:
 *
 *     if (conv?.controlMode === 'HUMAN') {
 *       const expired = conv.botResumesAt && conv.botResumesAt < new Date();
 *       if (!expired) return { allowed: false, reason: 'human_control' };
 *     }
 *     // expirado → continúa y el bot responde
 *
 * Un **temporizador** podía devolver el control mientras una recepcionista seguía
 * escribiendo. El plan lo prohíbe (T37): «impedir que un temporizador devuelva control
 * mientras existe una gestión humana activa. Devolución explícita, autorizada y auditada».
 *
 * El escenario: alguien toma una conversación complicada, y a los 30 minutos el bot vuelve
 * a intervenir en mitad del diálogo, contradiciendo o repitiendo lo que la persona acaba de
 * decir. Para el paciente es un sistema que se pisa a sí mismo.
 *
 * ## El equilibrio
 *
 * Bloquear para siempre tampoco sirve: si nadie ha tocado la conversación en horas, el
 * paciente se queda sin respuesta de nadie. Por eso se distingue entre **gestión activa**
 * —hay responsable asignado, o actividad humana reciente— y una pausa que quedó
 * abandonada.
 */

/** Ventana tras la cual una intervención humana deja de considerarse activa. */
const HUMAN_ACTIVITY_WINDOW_MS = 60 * 60 * 1000; // 1 hora

export interface ConversationControlState {
  /** BOT | HUMAN | BOT_PAUSED */
  controlMode: string;
  botResumesAt: Date | null;
  /** Responsable que tomó la conversación. */
  humanTakerId: string | null;
}

export interface HandoffEvaluationContext {
  now: Date;
  /** Último mensaje enviado por una persona del equipo en esta conversación. */
  lastHumanMessageAt: Date | null;
  /**
   * Hay un traspaso **aceptado** para esta conversación (T37).
   *
   * Aceptado, no meramente asignado: una alerta emitida no es atención. Mientras alguien
   * ha confirmado que lo atiende, ningún temporizador devuelve el control al bot —esa es
   * la «gestión humana activa» que el plan exige respetar—. Una tarea solo solicitada no
   * bloquea nada, porque si nadie mirase el aviso el paciente se quedaría sin respuesta de
   * nadie.
   */
  hasAcceptedHandoff?: boolean;
}

export type HandoffReason =
  | 'human_control'   // control humano vigente
  | 'human_active'    // temporizador vencido, pero hay gestión activa
  | 'paused'          // pausa vigente
  | 'unknown_mode';   // estado no reconocido: falla cerrado

export interface HandoffDecision {
  allowed: boolean;
  reason?: HandoffReason;
}

/** ¿Hay alguien atendiendo esta conversación ahora mismo? */
function hasActiveHumanHandling(
  state: ConversationControlState,
  ctx: HandoffEvaluationContext,
): boolean {
  // Un traspaso aceptado es la señal más fuerte: alguien afirmó explícitamente que lo
  // atiende. Se comprueba primero porque no depende de que haya escrito todavía.
  if (ctx.hasAcceptedHandoff) return true;

  // Un responsable asignado cuenta aunque todavía no haya escrito: puede estar leyendo el
  // historial o consultando la agenda.
  if (state.humanTakerId) return true;

  if (ctx.lastHumanMessageAt) {
    const elapsed = ctx.now.getTime() - ctx.lastHumanMessageAt.getTime();
    return elapsed < HUMAN_ACTIVITY_WINDOW_MS;
  }

  return false;
}

/**
 * Decide si el bot puede responder en esta conversación.
 *
 * `allowed: false` significa que el turno lo lleva una persona.
 */
export function evaluateHandoffControl(
  state: ConversationControlState | null,
  ctx: HandoffEvaluationContext,
): HandoffDecision {
  // Sin conversación registrada, es un primer contacto: el bot atiende.
  if (!state) return { allowed: true };

  const timerExpired =
    state.botResumesAt !== null && state.botResumesAt.getTime() <= ctx.now.getTime();

  if (state.controlMode === 'HUMAN') {
    // DEF-020: el temporizador NO basta para devolver el control.
    if (!timerExpired) return { allowed: false, reason: 'human_control' };
    if (hasActiveHumanHandling(state, ctx)) return { allowed: false, reason: 'human_active' };
    // Vencido y sin gestión activa: la conversación quedó abandonada, el bot retoma para
    // que el paciente no se quede sin respuesta de nadie.
    return { allowed: true };
  }

  if (state.controlMode === 'BOT_PAUSED') {
    if (!timerExpired) return { allowed: false, reason: 'paused' };
    if (hasActiveHumanHandling(state, ctx)) return { allowed: false, reason: 'human_active' };
    return { allowed: true };
  }

  if (state.controlMode === 'BOT') {
    // Devolución explícita: alguien liberó la conversación a propósito, así que ni
    // siquiera una actividad reciente lo impide.
    return { allowed: true };
  }

  // Modo no reconocido: falla cerrado. Un valor inesperado no debe interpretarse como
  // «el bot puede responder».
  return { allowed: false, reason: 'unknown_mode' };
}
