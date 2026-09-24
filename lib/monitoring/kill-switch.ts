/**
 * Interruptores de emergencia (T29).
 *
 * El plan pide algo muy concreto: «separar **detener marketing** de **detener toda
 * atención**».
 *
 * Hoy la única forma de parar algo es `whatsappEnabled: false` en una clínica, que apaga
 * todo. Eso convierte cualquier incidente en una decisión desproporcionada: si una
 * plantilla promocional se está enviando mal, la alternativa es dejarla correr o dejar a
 * los pacientes sin poder confirmar su cita de mañana. Ante esa disyuntiva, lo normal es
 * esperar — y esperar es la peor opción de las tres.
 *
 * ## Qué se puede parar
 *
 * Cuatro ejes, del más fino al más amplio:
 *
 *  - **por función**: seguimientos, recordatorios, ofertas de hueco, transcripción…
 *  - **por clínica**: una sola, sin tocar a las demás
 *  - **por mercado**: un país entero, si el problema es regulatorio
 *  - **global**: todo
 *
 * El más específico que resuelva el incidente es el correcto. Apagar de más tiene coste
 * para pacientes que no tienen nada que ver.
 *
 * ## Lo que NUNCA se para
 *
 * Los derechos de los pacientes y la atención de incidentes. Un interruptor que impidiera
 * ejercer una supresión, o que bloqueara la respuesta a un incidente, convertiría una
 * emergencia en dos. Es la misma lista de funciones protegidas que `lib/compliance/gate.ts`
 * exime del bloqueo por mercado, y por la misma razón.
 *
 * ## Falla abierto, a propósito
 *
 * Al revés que el resto del sistema. Si no se puede leer el estado de los interruptores
 * —la base no responde, la tabla no existe todavía—, se **permite** la operación.
 *
 * El motivo: estos interruptores existen para parar en una emergencia, no para autorizar.
 * La autorización ya la aplican el gate de mercado, el consentimiento y los permisos, todos
 * fallando cerrado. Si además esto fallara cerrado, un fallo de lectura dejaría a todas las
 * clínicas sin servicio sin que nadie lo hubiera decidido — un apagón por un error de
 * conexión.
 */

import type { PrismaClient } from '@prisma/client';

/** Funciones que se pueden detener. */
export type KillableFeature =
  | 'whatsapp_send'      // todo envío saliente
  | 'followups'          // seguimientos administrativos (T38)
  | 'reminders'          // recordatorios de cita (T17)
  | 'slot_offers'        // ofertas de hueco (T39)
  | 'marketing'          // envíos promocionales
  | 'ai_agent'           // respuestas generadas
  | 'transcription'      // notas de voz (T26)
  | 'calendar_sync';     // sincronización con Google Calendar

/**
 * Funciones que **ningún** interruptor puede detener.
 *
 * Misma lista que las funciones protegidas del gate de mercado, y por el mismo motivo:
 * cerrar un país a la venta no puede impedir que sus pacientes ejerzan derechos, y un
 * incidente no puede impedir que se atienda ese incidente.
 */
const NEVER_KILLABLE: ReadonlySet<string> = new Set([
  'privacy_request',
  'data_export',
  'incident_response',
  'support',
]);

export type KillScope =
  | { kind: 'global' }
  | { kind: 'market'; market: string }
  | { kind: 'shop'; shopId: string };

export interface KillSwitchState {
  feature: string;
  /** 'global' | 'market' | 'shop' */
  scopeKind: string;
  /** Código de mercado o id de clínica. Null en global. */
  scopeValue: string | null;
  active: boolean;
  reason: string;
  activatedBy: string;
  activatedAt: Date;
}

export interface KillDecision {
  allowed: boolean;
  /** Qué interruptor lo detuvo. Null si pasa. */
  blockedBy?: {
    feature: string;
    scope: string;
    reason: string;
    activatedBy: string;
    activatedAt: Date;
  };
}

/**
 * ¿Se puede ejecutar esta función ahora?
 *
 * Comprueba los tres ámbitos: global, mercado y clínica. Cualquiera que esté activo
 * detiene la operación — un interruptor global no se anula poniendo uno de clínica.
 */
export async function checkKillSwitch(
  prisma: PrismaClient,
  feature: KillableFeature | string,
  ctx: { shopId?: string; market?: string },
): Promise<KillDecision> {
  // Los derechos no se pueden apagar. Se comprueba primero, antes de leer nada.
  if (NEVER_KILLABLE.has(feature)) {
    return { allowed: true };
  }

  try {
    const active = await prisma.killSwitch.findFirst({
      where: {
        feature,
        active: true,
        OR: [
          { scopeKind: 'global' },
          ...(ctx.market ? [{ scopeKind: 'market', scopeValue: ctx.market }] : []),
          ...(ctx.shopId ? [{ scopeKind: 'shop', scopeValue: ctx.shopId }] : []),
        ],
      },
      // El ámbito más amplio primero: si hay uno global, es el que hay que comunicar.
      orderBy: { scopeKind: 'asc' },
    });

    if (!active) return { allowed: true };

    return {
      allowed: false,
      blockedBy: {
        feature: active.feature,
        scope: active.scopeValue
          ? `${active.scopeKind}:${active.scopeValue}`
          : 'global',
        reason: active.reason,
        activatedBy: active.activatedBy,
        activatedAt: active.activatedAt,
      },
    };
  } catch {
    // Falla abierto. Ver la nota de cabecera: un fallo de lectura no puede dejar a todas
    // las clínicas sin servicio sin que nadie lo haya decidido.
    return { allowed: true };
  }
}

export interface ActivateInput {
  feature: KillableFeature;
  scope: KillScope;
  /** Por qué se detiene. Obligatorio: un interruptor sin motivo nadie sabe cuándo quitarlo. */
  reason: string;
  /** Quién lo activa. Una persona, no «el sistema». */
  activatedBy: string;
}

/**
 * Activa un interruptor.
 *
 * Idempotente: activar dos veces el mismo no crea dos filas ni cambia quién lo activó
 * primero — en un incidente, varias personas pulsan el mismo botón a la vez.
 */
export async function activateKillSwitch(
  prisma: PrismaClient,
  input: ActivateInput,
): Promise<{ id: string; alreadyActive: boolean }> {
  if (!input.reason.trim()) {
    throw new Error('Un interruptor sin motivo no se puede revisar después.');
  }

  const scopeKind = input.scope.kind;
  const scopeValue =
    input.scope.kind === 'global'
      ? null
      : input.scope.kind === 'market'
        ? input.scope.market
        : input.scope.shopId;

  const existing = await prisma.killSwitch.findFirst({
    where: { feature: input.feature, scopeKind, scopeValue, active: true },
    select: { id: true },
  });

  if (existing) return { id: existing.id, alreadyActive: true };

  const created = await prisma.killSwitch.create({
    data: {
      feature: input.feature,
      scopeKind,
      scopeValue,
      active: true,
      reason: input.reason.trim(),
      activatedBy: input.activatedBy,
      activatedAt: new Date(),
    },
    select: { id: true },
  });

  return { id: created.id, alreadyActive: false };
}

/**
 * Desactiva un interruptor.
 *
 * Exige decir quién y por qué, igual que activarlo: reanudar el servicio tras un incidente
 * es una decisión tan seria como pararlo, y sin registro nadie sabe si se comprobó algo
 * antes de volver a encender.
 */
export async function deactivateKillSwitch(
  prisma: PrismaClient,
  id: string,
  by: string,
  reason: string,
): Promise<{ deactivated: boolean }> {
  if (!reason.trim()) {
    throw new Error('Reanudar exige motivo: sin él no consta que se comprobara nada.');
  }

  const updated = await prisma.killSwitch.updateMany({
    where: { id, active: true },
    data: {
      active: false,
      deactivatedBy: by,
      deactivatedAt: new Date(),
      deactivationReason: reason.trim(),
    },
  });

  return { deactivated: updated.count === 1 };
}

/** Interruptores activos. Para el panel de estado. */
export async function listActiveKillSwitches(
  prisma: PrismaClient,
): Promise<KillSwitchState[]> {
  const rows = await prisma.killSwitch.findMany({
    where: { active: true },
    orderBy: { activatedAt: 'desc' },
  });

  return rows.map((r) => ({
    feature: r.feature,
    scopeKind: r.scopeKind,
    scopeValue: r.scopeValue,
    active: r.active,
    reason: r.reason,
    activatedBy: r.activatedBy,
    activatedAt: r.activatedAt,
  }));
}

/** ¿Es una función que nunca puede detenerse? Para la interfaz de administración. */
export function isProtectedFromKillSwitch(feature: string): boolean {
  return NEVER_KILLABLE.has(feature);
}
