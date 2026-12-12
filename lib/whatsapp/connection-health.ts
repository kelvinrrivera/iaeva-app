/**
 * Salud accionable del canal oficial (T43).
 *
 * `health-check.ts` ya consulta a Meta y devuelve bloqueos. Lo que faltaba es lo que el
 * plan pide de verdad: **que el resultado sirva para actuar**.
 *
 * Tres cosas, cada una contra un fallo concreto.
 *
 * ## 1. El estado guardado no prueba conectividad
 *
 * `Shop.whatsappEnabled` dice lo que alguien configuró, no lo que funciona ahora. Un token
 * revocado, un número restringido por Meta o una plantilla rechazada no cambian esa
 * columna: la clínica ve «conectado» mientras los mensajes no salen.
 *
 * Por eso la comprobación es **activa** —se pregunta a Meta— pero **acotada**: con una
 * caché por clínica, porque abrir el panel con 500 clínicas no puede ser 1.500 peticiones
 * a la Graph API. El plan lo dice así: «verificación activa acotada».
 *
 * ## 2. No confundir «no pude preguntar» con «está roto»
 *
 * El chequeo anterior trataba cualquier excepción como `TOKEN_INVALID`, así que un corte
 * de red de treinta segundos le decía a la clínica que su token era inválido y que
 * contactara a soporte. Ahora `MetaGraphError.kind` separa transporte, auth, permisos,
 * cuota y 5xx, y un fallo de transporte abre un incidente **de transporte**, que se
 * resuelve solo.
 *
 * ## 3. Un incidente se cierra con evidencia
 *
 * El plan: «resolverlo solo con evidencia correspondiente». Un incidente se cierra cuando
 * un chequeo posterior comprueba que **esa causa concreta** desapareció — no porque hayan
 * pasado horas, no porque otra causa se arreglara.
 *
 * ## Lo que este módulo NO hace
 *
 * No añade proveedores, adaptadores ni transportes. Si falta configuración, **bloquea y
 * avisa**; no hay camino alternativo. Un fallback a otro canal convertiría un problema
 * visible en uno silencioso, y sacaría los mensajes del canal que la clínica autorizó.
 */

import type { PrismaClient } from '@prisma/client';
import { MetaGraphError } from './meta-graph';
import type { HealthCheckResult } from './health-types';

/**
 * Causas de incidente.
 *
 * Las cuatro que el plan nombra, más las que el chequeo ya sabía detectar.
 */
export type IncidentCause =
  | 'token_revoked'       // hay que reconectar la cuenta
  | 'number_restricted'   // Meta limitó el número; hay que hablar con Meta
  | 'template_rejected'   // una plantilla concreta no se aprobó
  | 'transport_down'      // no se pudo preguntar; se resuelve solo
  | 'subscription_lost'   // el webhook dejó de estar suscrito
  | 'payment_missing'     // sin método de pago no hay mensajes proactivos
  | 'not_verified'        // negocio sin verificar
  | 'not_configured'      // no hay número conectado
  | 'assistant_unavailable'; // la IA no pudo generar respuesta (no es de Meta)

export type IncidentSeverity = 'critical' | 'warning';

/** Qué hacer ante cada causa. Una causa sin acción deja a la clínica mirando un error. */
const ACTION_BY_CAUSE: Record<IncidentCause, string> = {
  token_revoked:
    'Vuelve a conectar WhatsApp desde Ajustes → WhatsApp. El acceso anterior dejó de ser válido.',
  number_restricted:
    'Meta ha restringido este número. Revisa el estado y las causas en Meta Business Manager.',
  template_rejected:
    'Una plantilla fue rechazada por Meta. Revísala y vuelve a enviarla a aprobación.',
  transport_down:
    'No se pudo contactar con Meta. Se reintenta automáticamente; no hace falta hacer nada.',
  subscription_lost:
    'La suscripción de webhook se cayó. Se repara automáticamente en el siguiente ciclo.',
  payment_missing:
    'Añade un método de pago en Meta. Sin él no se pueden enviar recordatorios ni confirmaciones.',
  not_verified:
    'Verifica tu negocio en Meta. Sin verificar, el envío a pacientes nuevos está limitado.',
  not_configured:
    'Conecta un número de WhatsApp desde Ajustes → WhatsApp.',
  assistant_unavailable:
    'El asistente no está pudiendo contestar: los pacientes reciben un mensaje de disculpa. Atiende las conversaciones desde Conversaciones y avisa a soporte de IAEVA.',
};

/**
 * Causas que no observa el chequeo de Meta. Ese chequeo no puede ver si la IA responde,
 * así que no debe cerrarlas por no haberlas visto: las cierra la siguiente respuesta
 * correcta del asistente.
 */
const NOT_OBSERVED_BY_META_CHECK: ReadonlySet<IncidentCause> = new Set(['assistant_unavailable']);

/**
 * Causas cuya sola presencia impide enviar.
 *
 * `payment_missing` y `not_verified` **no** están: limitan el envío proactivo, pero
 * responder dentro de la ventana de 24 h sigue funcionando. Tratarlas como caída total
 * dejaría a los pacientes sin respuesta por un problema de facturación.
 */
const BLOCKING_CAUSES: ReadonlySet<IncidentCause> = new Set([
  'token_revoked',
  'number_restricted',
  'not_configured',
]);

export interface OpenIncidentInput {
  cause: IncidentCause;
  severity?: IncidentSeverity;
  phoneNumberId?: string | null;
  displayPhone?: string | null;
  detail?: string | null;
}

export interface IncidentRecord {
  id: string;
  cause: string;
  severity: string;
  displayPhone: string | null;
  action: string;
  occurrences: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

/**
 * Abre un incidente, o actualiza el que ya estaba abierto por la misma causa.
 *
 * **Idempotente por `(shopId, cause, phoneNumberId)`.** Cien chequeos con el mismo token
 * revocado son un incidente que lleva cien ciclos fallando, no cien incidentes. La
 * distinción importa para el panel: `occurrences` separa un parpadeo de un corte
 * sostenido, y `firstSeenAt` responde a «¿desde cuándo?».
 */
export async function openIncident(
  prisma: PrismaClient,
  ctx: { shopId: string },
  input: OpenIncidentInput,
  now: Date = new Date(),
): Promise<{ id: string; isNew: boolean; occurrences: number }> {
  const phoneNumberId = input.phoneNumberId ?? null;

  const existing = await prisma.channelIncident.findFirst({
    where: {
      shopId: ctx.shopId,
      cause: input.cause,
      phoneNumberId,
      resolvedAt: null,
    },
    select: { id: true, occurrences: true },
  });

  if (existing) {
    const updated = await prisma.channelIncident.update({
      where: { id: existing.id },
      data: {
        occurrences: { increment: 1 },
        lastSeenAt: now,
        // El detalle se refresca: el último error es más útil que el primero.
        ...(input.detail !== undefined ? { detail: input.detail } : {}),
      },
      select: { id: true, occurrences: true },
    });
    return { id: updated.id, isNew: false, occurrences: updated.occurrences };
  }

  const created = await prisma.channelIncident.create({
    data: {
      shopId: ctx.shopId,
      cause: input.cause,
      severity: input.severity ?? (BLOCKING_CAUSES.has(input.cause) ? 'critical' : 'warning'),
      phoneNumberId,
      displayPhone: input.displayPhone ?? null,
      action: ACTION_BY_CAUSE[input.cause],
      detail: input.detail ?? null,
      occurrences: 1,
      firstSeenAt: now,
      lastSeenAt: now,
    },
    select: { id: true, occurrences: true },
  });

  return { id: created.id, isNew: true, occurrences: created.occurrences };
}

/**
 * Cierra los incidentes de las causas que un chequeo comprobó que ya no ocurren.
 *
 * `observedCauses` son las causas que **este** chequeo vio. Todo incidente abierto cuya
 * causa no esté en esa lista se cierra, porque se miró y no estaba.
 *
 * La evidencia es obligatoria (`resolvedBy`), y la base lo impone: un incidente cerrado
 * sin decir qué lo cerró es un incidente oculto.
 *
 * **Un chequeo que falló no cierra nada.** Si no se pudo preguntar a Meta, no se observó
 * la ausencia de la causa: se observó la ausencia de respuesta. Por eso quien llama pasa
 * `checkSucceeded`.
 */
export async function resolveAbsentIncidents(
  prisma: PrismaClient,
  ctx: { shopId: string },
  observedCauses: Set<IncidentCause>,
  evidence: string,
  opts: { checkSucceeded: boolean; now?: Date } = { checkSucceeded: true },
): Promise<{ resolved: number }> {
  if (!opts.checkSucceeded) return { resolved: 0 };

  if (!evidence.trim()) {
    throw new Error('Cerrar un incidente exige decir qué lo comprobó.');
  }

  const abiertos = await prisma.channelIncident.findMany({
    where: { shopId: ctx.shopId, resolvedAt: null },
    select: { id: true, cause: true },
  });

  const aCerrar = abiertos
    .filter((i) => !observedCauses.has(i.cause as IncidentCause))
    .filter((i) => !NOT_OBSERVED_BY_META_CHECK.has(i.cause as IncidentCause))
    .map((i) => i.id);

  if (aCerrar.length === 0) return { resolved: 0 };

  const r = await prisma.channelIncident.updateMany({
    where: { id: { in: aCerrar }, resolvedAt: null },
    data: { resolvedAt: opts.now ?? new Date(), resolvedBy: evidence.trim() },
  });

  return { resolved: r.count };
}

/** Incidentes abiertos de una clínica, los críticos primero. */
export async function listOpenIncidents(
  prisma: PrismaClient,
  ctx: { shopId: string },
): Promise<IncidentRecord[]> {
  const rows = await prisma.channelIncident.findMany({
    where: { shopId: ctx.shopId, resolvedAt: null },
    orderBy: [{ severity: 'asc' }, { firstSeenAt: 'asc' }],
    select: {
      id: true, cause: true, severity: true, displayPhone: true,
      action: true, occurrences: true, firstSeenAt: true, lastSeenAt: true,
    },
  });
  return rows;
}

/**
 * Traduce el error de una llamada a Meta en una causa de incidente.
 *
 * Es la corrección del punto 2 de la cabecera: `kind` viene de `metaFetch`, que ya sabe si
 * hubo respuesta o no.
 *
 * Un `rate_limit` o un `server` **no abren incidente**: son de Meta y transitorios.
 * Devolver `null` significa «no hay nada que contarle a la clínica».
 */
export function causeFromError(error: unknown): IncidentCause | null {
  if (!(error instanceof MetaGraphError)) return null;

  switch (error.kind) {
    case 'transport':
      return 'transport_down';
    case 'auth':
      return 'token_revoked';
    case 'permission':
      // El token es válido pero no puede operar sobre este número: en la práctica, Meta
      // ha restringido el acceso a ese recurso.
      return 'number_restricted';
    case 'rate_limit':
    case 'server':
      return null;
    default:
      return null;
  }
}

/** Causas que corresponden a los bloqueos que devuelve `runHealthCheck`. */
const CAUSE_BY_BLOCKER: Record<string, IncidentCause> = {
  NO_PHONE_NUMBER: 'not_configured',
  TOKEN_INVALID: 'token_revoked',
  PHONE_BLOCKED: 'number_restricted',
  WABA_BLOCKED: 'number_restricted',
  NO_PAYMENT: 'payment_missing',
  NOT_VERIFIED: 'not_verified',
  // `PHONE_PENDING` y `PHONE_NOT_REGISTERED` no abren incidente: son estados normales de
  // un alta en curso, no averías. Avisar de ellos como incidente enseña a la clínica a
  // ignorar los avisos.
};

const CAUSE_BY_ISSUE: Record<string, IncidentCause> = {
  SUBSCRIPTION_LOST: 'subscription_lost',
  SUBSCRIPTION_FIELDS_INCOMPLETE: 'subscription_lost',
};

/** Causas presentes en un resultado de chequeo. */
export function causesFromHealthCheck(result: HealthCheckResult): Set<IncidentCause> {
  const causes = new Set<IncidentCause>();
  for (const b of [...result.critical, ...result.warnings]) {
    const c = CAUSE_BY_BLOCKER[b.code];
    if (c) causes.add(c);
  }
  for (const i of result.recoverable) {
    const c = CAUSE_BY_ISSUE[i.code];
    if (c) causes.add(c);
  }
  return causes;
}

/**
 * ¿Se puede enviar por el canal oficial ahora mismo?
 *
 * **Falla cerrado**, al revés que los interruptores de emergencia. Aquí no saber es no
 * enviar: un envío a ciegas contra un canal restringido gasta la reputación del número y
 * el mensaje no llega igualmente.
 *
 * La excepción es `transport_down`: no saber si Meta responde no es saber que el canal
 * está restringido, y bloquear por un corte de red dejaría a los pacientes sin
 * recordatorios por algo que se arregla solo. Ese caso lo resuelve el reintento del
 * outbox, que ya existe.
 */
export async function canSendOnOfficialChannel(
  prisma: PrismaClient,
  ctx: { shopId: string },
): Promise<{ allowed: boolean; blockedBy?: IncidentRecord }> {
  const abiertos = await listOpenIncidents(prisma, ctx);

  const bloqueante = abiertos.find((i) =>
    BLOCKING_CAUSES.has(i.cause as IncidentCause),
  );

  if (bloqueante) return { allowed: false, blockedBy: bloqueante };
  return { allowed: true };
}

/**
 * Cada cuánto se puede repreguntar a Meta por la misma clínica.
 *
 * El «acotada» del plan. Cinco minutos: suficiente para que el panel de un operador no
 * dispare una consulta por cada refresco, y poco para que un token revocado se detecte
 * dentro del mismo turno de trabajo.
 */
export const ACTIVE_CHECK_INTERVAL_MS = 5 * 60 * 1000;

/**
 * ¿Toca repreguntar a Meta?
 *
 * `force` existe para el botón «comprobar ahora» del panel: cuando una persona está
 * mirando y acaba de arreglar algo en Meta, esperar cinco minutos es exactamente lo que
 * no quiere.
 */
export function shouldRunActiveCheck(
  lastCheckAt: Date | null | undefined,
  opts: { force?: boolean; now?: Date } = {},
): boolean {
  if (opts.force) return true;
  if (!lastCheckAt) return true;
  const now = opts.now ?? new Date();
  return now.getTime() - lastCheckAt.getTime() >= ACTIVE_CHECK_INTERVAL_MS;
}
