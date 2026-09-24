/**
 * Finalidades, consentimiento y baja (T08).
 *
 * Antes de este módulo no existía ningún registro de consentimiento: no había forma de que
 * un paciente dejara de recibir mensajes de marketing.
 *
 * Decisiones de diseño, tomadas de T08 y 03-CUMPLIMIENTO §2:
 *
 *  - **Las finalidades no se mezclan.** Recordar una cita y enviar una promoción son
 *    tratamientos distintos. Que alguien pida cita no le convierte en destinatario
 *    comercial, y darse de baja de promociones no cancela sus recordatorios.
 *  - **Ausencia de decisión no es permiso.** El marketing se deniega salvo concesión
 *    explícita registrada.
 *  - **El servicio no depende de consentimiento.** Confirmar la cita que la persona pidió
 *    es la ejecución de lo solicitado; exigir una casilla para eso sería falso
 *    consentimiento.
 *  - **Append-only.** Revocar añade un evento, no borra el anterior: hay que poder
 *    demostrar qué se concedió y cuándo se retiró.
 *  - **El entrenamiento con datos de pacientes está deshabilitado globalmente**, no es
 *    configurable. Ninguna preferencia puede activarlo.
 *
 * Este módulo decide sobre **permiso de contacto**. No determina la base jurídica del
 * tratamiento, que se fija por mercado en el dossier correspondiente: el plan advierte de
 * «no equiparar todos los tratamientos a consentimiento».
 */

import type { PrismaClient } from '@prisma/client';

/** Finalidades separadas. Cada una se autoriza por su cuenta. */
export type Purpose =
  | 'service'        // ejecución de lo solicitado: confirmar, recordar, reprogramar
  | 'transactional'  // avisos operativos necesarios
  | 'marketing'      // promociones y captación
  | 'analytics'      // medición opcional
  | 'audio'          // procesamiento de notas de voz
  | 'training';      // entrenamiento de modelos — deshabilitado

export type Channel = 'whatsapp' | 'email' | 'sms';

/**
 * Finalidades que no requieren consentimiento porque son la ejecución del servicio pedido.
 *
 * Nota: esto autoriza el **contacto**, no cualquier contenido. Un recordatorio de cita
 * puede revelar datos de salud aun sin diagnóstico (03-CUMPLIMIENTO §3), así que su
 * redacción debe ser discreta — eso lo cubre la localización (T41), no este módulo.
 */
const NO_CONSENT_REQUIRED: ReadonlySet<Purpose> = new Set<Purpose>([
  'service',
  'transactional',
]);

/**
 * Finalidades deshabilitadas globalmente por decisión de producto.
 *
 * El plan maestro: «No habilitar entrenamiento con conversaciones de pacientes». No es una
 * preferencia que el consentimiento pueda levantar.
 */
const GLOBALLY_DISABLED: ReadonlySet<Purpose> = new Set<Purpose>(['training']);

export interface ConsentContext {
  shopId: string;
}

export type ContactReasonCode =
  | 'ALLOWED_BY_PURPOSE'
  | 'ALLOWED_BY_CONSENT'
  | 'NO_CONSENT'
  | 'REVOKED'
  | 'PURPOSE_DISABLED';

export interface ContactDecision {
  allowed: boolean;
  reasonCode: ContactReasonCode;
  /** Versión del aviso con la que se concedió, cuando aplica. */
  noticeVersion: string | null;
}

/**
 * ¿Se puede contactar a esta persona para esta finalidad por este canal?
 *
 * El dispatcher debe llamarla **justo antes de enviar**, no al encolar: una baja mientras
 * el mensaje espera en cola tiene que impedir la salida (MSG-03).
 */
export async function canContact(
  prisma: PrismaClient,
  context: ConsentContext,
  clientId: string,
  purpose: Purpose,
  channel: Channel,
): Promise<ContactDecision> {
  if (GLOBALLY_DISABLED.has(purpose)) {
    return { allowed: false, reasonCode: 'PURPOSE_DISABLED', noticeVersion: null };
  }

  if (NO_CONSENT_REQUIRED.has(purpose)) {
    return { allowed: true, reasonCode: 'ALLOWED_BY_PURPOSE', noticeVersion: null };
  }

  // La decisión vigente es el evento más reciente. El filtro por shopId mantiene el
  // aislamiento: un permiso dado a una clínica no vale para otra.
  const latest = await prisma.consentEvent.findFirst({
    where: { shopId: context.shopId, clientId, purpose, channel },
    orderBy: { createdAt: 'desc' },
  });

  if (!latest) {
    // Ausencia de decisión no es permiso.
    return { allowed: false, reasonCode: 'NO_CONSENT', noticeVersion: null };
  }

  if (!latest.granted) {
    return { allowed: false, reasonCode: 'REVOKED', noticeVersion: null };
  }

  return {
    allowed: true,
    reasonCode: 'ALLOWED_BY_CONSENT',
    noticeVersion: latest.noticeVersion,
  };
}

export interface RecordConsentInput {
  clientId: string;
  purpose: Purpose;
  channel: Channel;
  granted: boolean;
  /** Versión exacta del aviso mostrado. Obligatoria al conceder. */
  noticeVersion?: string | null;
  source?: string;
}

/**
 * Registra una decisión de consentimiento.
 *
 * Añade un evento; nunca modifica los anteriores.
 */
export async function recordConsent(
  prisma: PrismaClient,
  context: ConsentContext,
  input: RecordConsentInput,
): Promise<void> {
  await prisma.consentEvent.create({
    data: {
      shopId: context.shopId,
      clientId: input.clientId,
      purpose: input.purpose,
      channel: input.channel,
      granted: input.granted,
      noticeVersion: input.granted ? (input.noticeVersion ?? null) : null,
      source: input.source ?? 'staff',
    },
  });
}

export interface RevokeConsentInput {
  clientId: string;
  purpose: Purpose;
  channel: Channel;
  source?: string;
}

/**
 * Revoca una finalidad.
 *
 * Deliberadamente acotado a una finalidad y un canal: darse de baja de promociones no
 * puede retirar los avisos de la cita que la persona sigue teniendo.
 */
export async function revokeConsent(
  prisma: PrismaClient,
  context: ConsentContext,
  input: RevokeConsentInput,
): Promise<void> {
  await recordConsent(prisma, context, {
    clientId: input.clientId,
    purpose: input.purpose,
    channel: input.channel,
    granted: false,
    source: input.source ?? 'patient_reply',
  });
}
