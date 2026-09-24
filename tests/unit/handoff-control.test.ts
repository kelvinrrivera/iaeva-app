/**
 * T23 / T37 / DEF-020 — Continuidad del control humano.
 *
 * El defecto original: `shouldBotRespond` devolvía el control al bot en cuanto
 * `botResumesAt` vencía, **sin mirar si había alguien atendiendo**. Una recepcionista en
 * mitad de una conversación difícil veía cómo el bot volvía a intervenir a los 30 minutos,
 * repitiendo o contradiciendo lo que acababa de escribir.
 *
 * La función es pura, así que se prueba aquí y no contra la base: el fallo de un caso
 * señala la lógica, no el fixture.
 *
 * El equilibrio que defienden estas pruebas tiene dos lados, y ambos importan:
 *
 *  - bloquear mientras hay gestión activa (si no, el bot pisa a la persona);
 *  - **soltar** cuando la pausa quedó abandonada (si no, el paciente se queda sin
 *    respuesta de nadie, que es el fallo que menos se nota y más daña).
 */

import { describe, it, expect } from 'vitest';
import {
  evaluateHandoffControl,
  type ConversationControlState,
} from '@/lib/whatsapp/handoff-control';

const AHORA = new Date('2026-09-22T12:00:00Z');
const hace = (min: number) => new Date(AHORA.getTime() - min * 60_000);
const dentroDe = (min: number) => new Date(AHORA.getTime() + min * 60_000);

const estado = (over: Partial<ConversationControlState> = {}): ConversationControlState => ({
  controlMode: 'BOT',
  botResumesAt: null,
  humanTakerId: null,
  ...over,
});

const ctx = (over: Partial<{ lastHumanMessageAt: Date | null; hasAcceptedHandoff: boolean }> = {}) => ({
  now: AHORA,
  lastHumanMessageAt: null,
  ...over,
});

describe('primer contacto', () => {
  it('sin conversación registrada, el bot atiende', () => {
    expect(evaluateHandoffControl(null, ctx()).allowed).toBe(true);
  });
});

describe('control humano vigente', () => {
  it('el bot no responde mientras el temporizador corre', () => {
    const d = evaluateHandoffControl(
      estado({ controlMode: 'HUMAN', botResumesAt: dentroDe(20) }),
      ctx(),
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe('human_control');
  });

  it('sin temporizador, el control humano no caduca solo', () => {
    // `botResumesAt: null` significa que nadie programó una devolución.
    const d = evaluateHandoffControl(estado({ controlMode: 'HUMAN' }), ctx());
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe('human_control');
  });
});

describe('DEF-020 — el temporizador no basta para devolver el control', () => {
  it('vencido, pero con responsable asignado: el bot calla', () => {
    // Puede estar leyendo el historial sin haber escrito todavía.
    const d = evaluateHandoffControl(
      estado({ controlMode: 'HUMAN', botResumesAt: hace(60), humanTakerId: 'user_1' }),
      ctx(),
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe('human_active');
  });

  it('vencido, pero con actividad humana reciente: el bot calla', () => {
    const d = evaluateHandoffControl(
      estado({ controlMode: 'HUMAN', botResumesAt: hace(60) }),
      ctx({ lastHumanMessageAt: hace(10) }),
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe('human_active');
  });

  it('vencido y con traspaso aceptado: el bot calla (T37)', () => {
    // Aceptado, no meramente asignado: alguien confirmó que lo atiende.
    const d = evaluateHandoffControl(
      estado({ controlMode: 'HUMAN', botResumesAt: hace(180) }),
      ctx({ hasAcceptedHandoff: true }),
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe('human_active');
  });

  it('una alerta solo emitida NO detiene al bot', () => {
    // El otro lado del equilibrio: si una alerta que nadie miró bloqueara la conversación,
    // el paciente esperaría indefinidamente a una persona que no va a llegar.
    const d = evaluateHandoffControl(
      estado({ controlMode: 'HUMAN', botResumesAt: hace(180) }),
      ctx({ hasAcceptedHandoff: false }),
    );
    expect(d.allowed).toBe(true);
  });
});

describe('pausa abandonada', () => {
  it('vencida y sin nadie atendiendo: el bot retoma', () => {
    const d = evaluateHandoffControl(
      estado({ controlMode: 'HUMAN', botResumesAt: hace(120) }),
      ctx({ lastHumanMessageAt: hace(300) }),
    );
    expect(d.allowed).toBe(true);
  });

  it('la actividad humana caduca a la hora', () => {
    // 61 minutos: fuera de la ventana. El límite es arbitrario pero explícito.
    const d = evaluateHandoffControl(
      estado({ controlMode: 'HUMAN', botResumesAt: hace(120) }),
      ctx({ lastHumanMessageAt: hace(61) }),
    );
    expect(d.allowed).toBe(true);
  });

  it('justo dentro de la ventana todavía bloquea', () => {
    const d = evaluateHandoffControl(
      estado({ controlMode: 'HUMAN', botResumesAt: hace(120) }),
      ctx({ lastHumanMessageAt: hace(59) }),
    );
    expect(d.allowed).toBe(false);
  });
});

describe('BOT_PAUSED', () => {
  it('pausa vigente bloquea', () => {
    const d = evaluateHandoffControl(
      estado({ controlMode: 'BOT_PAUSED', botResumesAt: dentroDe(10) }),
      ctx(),
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe('paused');
  });

  it('pausa vencida sin gestión activa libera', () => {
    const d = evaluateHandoffControl(
      estado({ controlMode: 'BOT_PAUSED', botResumesAt: hace(10) }),
      ctx(),
    );
    expect(d.allowed).toBe(true);
  });

  it('pausa vencida con traspaso aceptado sigue bloqueando', () => {
    const d = evaluateHandoffControl(
      estado({ controlMode: 'BOT_PAUSED', botResumesAt: hace(10) }),
      ctx({ hasAcceptedHandoff: true }),
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe('human_active');
  });
});

describe('devolución explícita', () => {
  it('modo BOT responde aunque haya actividad humana reciente', () => {
    // Alguien liberó la conversación a propósito. La devolución explícita manda sobre la
    // heurística de actividad.
    const d = evaluateHandoffControl(
      estado({ controlMode: 'BOT', humanTakerId: 'user_1' }),
      ctx({ lastHumanMessageAt: hace(1), hasAcceptedHandoff: true }),
    );
    expect(d.allowed).toBe(true);
  });
});

describe('falla cerrado', () => {
  it('un modo no reconocido no autoriza al bot', () => {
    // Un valor inesperado —una migración a medias, un dato corrupto— no debe leerse como
    // «el bot puede responder».
    const d = evaluateHandoffControl(estado({ controlMode: 'ALGO_RARO' }), ctx());
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe('unknown_mode');
  });

  it('cadena vacía tampoco autoriza', () => {
    expect(evaluateHandoffControl(estado({ controlMode: '' }), ctx()).allowed).toBe(false);
  });
});
