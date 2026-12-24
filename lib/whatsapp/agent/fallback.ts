/**
 * Segundo proveedor de IA para cuando el principal no responde.
 *
 * **Apagado salvo que se active a propósito** con `AI_FALLBACK_MODEL`: usarlo significa enviar
 * conversaciones de pacientes a otro proveedor, y eso exige tenerlo antes en el registro de
 * encargados del tratamiento. Que exista la clave no basta para activarlo.
 */

import { createAnthropic } from '@ai-sdk/anthropic';
import type { LanguageModel } from 'ai';

export function fallbackModel(env: NodeJS.ProcessEnv = process.env): { id: string; model: LanguageModel } | null {
  const id = env.AI_FALLBACK_MODEL?.trim();
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!id?.startsWith('claude-') || !apiKey) return null;
  return { id, model: createAnthropic({ apiKey })(id) };
}

/**
 * Con suplente, el principal tiene un límite por paso: la petición dura 60 s como mucho y
 * tiene que quedar tiempo para el segundo intento. Sin suplente, cortar antes no ayuda.
 */
export const PRIMARY_TIMEOUT = { totalMs: 32_000, stepMs: 20_000 };
export const FALLBACK_TIMEOUT = { totalMs: 22_000 };

/** Herramientas que cambian algo real. Repetir el turno tras una de ellas la haría dos veces. */
const DONE_REPLY: Record<string, string> = {
  create_appointment: 'Tu cita ha quedado reservada. Si necesitas cambiar algo, escríbeme.',
  reschedule_appointment: 'Tu cita ha quedado cambiada. Si necesitas algo más, escríbeme.',
  cancel_appointment: 'Tu cita ha quedado cancelada. Si quieres otra, escríbeme.',
  set_advance_preference: 'He guardado tu preferencia. Si necesitas algo más, escríbeme.',
  escalate_to_human: 'Te paso con una persona del equipo. En cuanto estén disponibles te responden por aquí.',
};

export interface EffectLog {
  /** Empezó y no sabemos cómo acabó. */
  pending: number;
  /** Terminaron bien, en orden. */
  done: Array<{ tool: string; appointmentId?: string }>;
}

/** Anota qué herramientas con efecto se ejecutaron en este intento. */
export function trackEffects<T extends Record<string, any>>(tools: T, log: EffectLog): T {
  const out: Record<string, any> = { ...tools };
  for (const name of Object.keys(DONE_REPLY)) {
    const original = out[name]?.execute;
    if (!original) continue;
    out[name] = {
      ...out[name],
      execute: async (...args: unknown[]) => {
        log.pending++;
        const result = await original(...args);
        log.pending--;
        if (result?.ok !== false) log.done.push({ tool: name, appointmentId: result?.appointmentId });
        return result;
      },
    };
  }
  return out as T;
}

export const doneReply = (log: EffectLog): string | null =>
  log.done.length ? DONE_REPLY[log.done[log.done.length - 1].tool] : null;
