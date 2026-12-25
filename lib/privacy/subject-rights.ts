/**
 * Ejercicio de derechos del paciente (T19).
 *
 * Acceso, exportación y supresión de los datos de una persona concreta. Es distinto de
 * `lib/privacy/requests.ts`, que atiende las notificaciones de borrado de Meta: aquí la
 * solicitud viene del paciente o de la clínica en su nombre, y hay datos propios que
 * localizar de verdad.
 *
 * ## La afirmación que este módulo no permite hacer
 *
 * **Una supresión que conserva datos no se marca `completed`.** El plan lo exige —«no
 * marcar completed con pasos obligatorios pendientes»— y existe un estado para decirlo:
 * `partially_retained`. Importa porque la respuesta al paciente cambia por completo: «se
 * han borrado todos tus datos» es falso si las facturas se conservan cinco años por
 * obligación fiscal, y esa falsedad es la que convierte un trámite correcto en una
 * infracción.
 *
 * Así que la supresión devuelve **qué se borró y qué se conservó, con el motivo y el
 * plazo de cada categoría**. Sin excusa global: una obligación fiscal justifica retener
 * facturas, no el historial de conversación.
 *
 * ## Exportación: solo datos propios
 *
 * El plan lo acota: «acceso/exportación contiene solo datos propios y **no notas de
 * terceros**». Una nota interna que un profesional escribió sobre la organización de la
 * agenda no es un dato del paciente aunque le mencione, y entregarla expondría a quien la
 * escribió.
 *
 * ## Lo que no hace
 *
 * No verifica identidad: eso ocurre antes, y el plan pide explícitamente que los casos
 * dudosos —número reciclado, representante de un menor— pasen a una persona. No borra de
 * backups: eso requiere reaplicar tombstones tras una restauración, y se documenta como
 * pendiente en vez de fingirse.
 */

import type { PrismaClient } from '@prisma/client';
import { retentionFor, type RetentionCategory } from './retention';

export type SubjectRequestType = 'access' | 'export' | 'erasure' | 'rectification';

/**
 * Estados del plan, en orden de avance.
 *
 * `partially_retained` es terminal igual que `completed`: la diferencia está en lo que se
 * le puede decir al paciente.
 */
export type SubjectRequestStatus =
  | 'received'
  | 'identity_pending'
  | 'verified'
  | 'processing'
  | 'partially_retained'
  | 'completed'
  | 'rejected';

/** Qué se conservó y por qué. Una línea por categoría, nunca un motivo global. */
export interface RetainedCategory {
  category: RetentionCategory;
  recordCount: number;
  /** Por qué no se borró. Texto administrativo, verificable. */
  reason: string;
  /** Cuándo podrá borrarse, si hay plazo. `null` = sin plazo decidido. */
  retainedUntil: Date | null;
}

export interface ErasureReceipt {
  status: Extract<SubjectRequestStatus, 'completed' | 'partially_retained'>;
  /** Categorías efectivamente borradas y cuántos registros. */
  deleted: Array<{ category: string; recordCount: number }>;
  /** Categorías conservadas, con motivo y plazo. */
  retained: RetainedCategory[];
  executedAt: Date;
}

/**
 * Categorías que **no** se borran a petición, con su motivo.
 *
 * Cada una responde a una obligación concreta, no a una preferencia. Se declaran aquí para
 * que la respuesta al paciente pueda citarlas una a una en vez de escudarse en «motivos
 * legales».
 *
 * **Límite declarado:** `legallyConfirmed` es `false` en todas las categorías del registro
 * de retención. Estos plazos son defaults de staging, no una determinación jurídica, y no
 * se presentan como tal ante el paciente.
 */
const RETAINED_ON_ERASURE: ReadonlyArray<{
  category: RetentionCategory;
  reason: string;
}> = [
  {
    category: 'invoices',
    reason:
      'Obligación de conservación contable y fiscal. No incluye el contenido de las ' +
      'conversaciones, solo el registro económico.',
  },
  {
    category: 'consent_events',
    reason:
      'Prueba de qué se autorizó y cuándo. Borrarla impediría demostrar que un contacto ' +
      'anterior estaba permitido, en perjuicio del propio paciente.',
  },
  {
    category: 'audit_events',
    reason:
      'Registro de quién accedió a qué. Es la trazabilidad que permite detectar un acceso ' +
      'indebido a los datos de esta misma persona.',
  },
];

export interface SubjectContext {
  shopId: string;
}

/**
 * Datos exportables de un paciente.
 *
 * Estructura plana y legible: un export que solo un programador entiende no sirve para
 * ejercer un derecho.
 */
export interface SubjectExport {
  generatedAt: Date;
  client: {
    name: string | null;
    phoneNumber: string;
    email: string | null;
    createdAt: Date;
  };
  appointments: Array<{
    startTime: Date;
    endTime: Date;
    status: string;
    serviceName: string | null;
  }>;
  conversations: Array<{
    role: string;
    content: string;
    createdAt: Date;
  }>;
  consents: Array<{
    purpose: string;
    channel: string;
    granted: boolean;
    createdAt: Date;
  }>;
  /**
   * Qué se ha dejado fuera y por qué.
   *
   * Un export silencioso sobre sus propias omisiones hace creer que no hay más datos.
   */
  excluded: string[];
}

/**
 * Exporta los datos de un paciente.
 *
 * Todas las consultas van acotadas por `shopId` **y** por el paciente: un export es
 * precisamente el sitio donde una consulta mal filtrada entrega datos de otra persona en
 * un fichero que se descarga y se reenvía.
 */
export async function exportSubjectData(
  prisma: PrismaClient,
  ctx: SubjectContext,
  clientId: string,
  opts: { now?: Date } = {},
): Promise<SubjectExport | null> {
  const now = opts.now ?? new Date();

  const client = await prisma.client.findFirst({
    where: { id: clientId, shopId: ctx.shopId },
    select: {
      name: true, phoneNumber: true, email: true, createdAt: true,
    },
  });

  if (!client) return null;

  const [appointments, conversations, consents] = await Promise.all([
    prisma.appointment.findMany({
      where: { clientId, shopId: ctx.shopId },
      orderBy: { startTime: 'desc' },
      select: {
        startTime: true, endTime: true, status: true,
        service: { select: { name: true } },
      },
    }),
    prisma.chatHistory.findMany({
      where: { clientId, shopId: ctx.shopId },
      orderBy: { createdAt: 'asc' },
      select: { role: true, content: true, createdAt: true },
    }),
    prisma.consentEvent.findMany({
      where: { clientId, shopId: ctx.shopId },
      orderBy: { createdAt: 'asc' },
      select: { purpose: true, channel: true, granted: true, createdAt: true },
    }),
  ]);

  return {
    generatedAt: now,
    client: {
      name: client.name,
      phoneNumber: client.phoneNumber,
      email: client.email,
      createdAt: client.createdAt,
    },
    appointments: appointments.map((a) => ({
      startTime: a.startTime,
      endTime: a.endTime,
      status: a.status,
      serviceName: a.service?.name ?? null,
    })),
    conversations,
    consents,
    // Se declara lo omitido: un export que calla sus propias exclusiones hace creer que
    // no hay más datos.
    excluded: [
      'Notas internas del equipo: son observaciones de quien las escribió sobre la ' +
      'organización del trabajo, no datos del paciente, y entregarlas expondría a terceros.',
      'Copias de seguridad: se conservan por el plazo de la política de backups y se ' +
      'sobrescriben en su ciclo. No son accesibles como registro individual.',
    ],
  };
}

/**
 * Suprime los datos de un paciente, conservando lo que hay obligación de conservar.
 *
 * Devuelve un **recibo** con lo borrado y lo retenido. El estado resultante es
 * `partially_retained` siempre que quede algo, nunca `completed`: decirle a alguien que se
 * borró todo cuando no es cierto es peor que explicarle qué se conserva y por qué.
 */
export async function eraseSubjectData(
  prisma: PrismaClient,
  ctx: SubjectContext,
  clientId: string,
  opts: { now?: Date; dryRun?: boolean } = {},
): Promise<ErasureReceipt | null> {
  const now = opts.now ?? new Date();

  const client = await prisma.client.findFirst({
    where: { id: clientId, shopId: ctx.shopId },
    select: { id: true, phoneNumber: true },
  });

  if (!client) return null;
  // El teléfono original: lo que enlaza al paciente con el chat, la bandeja, los envíos y las
  // citas guardadas antes de existir la ficha (seguridad 2026-12-22, A5).
  const phone = client.phoneNumber;

  // ── Qué se conserva, y cuánto ───────────────────────────────────────────────
  const retained: RetainedCategory[] = [];

  for (const { category, reason } of RETAINED_ON_ERASURE) {
    const count = await countRetained(prisma, ctx, clientId, category);
    if (count === 0) continue;

    const rule = retentionFor(category);
    retained.push({
      category,
      recordCount: count,
      reason,
      retainedUntil: rule.ttlMs === null ? null : new Date(now.getTime() + rule.ttlMs),
    });
  }

  // ── Qué se borra ────────────────────────────────────────────────────────────
  const deleted: Array<{ category: string; recordCount: number }> = [];

  const shopId = ctx.shopId;
  const anonPhone = `anon:${clientId}`;
  const chatWhere = { shopId, OR: [{ clientId }, { phoneNumber: phone }] };
  const convWhere = { shopId, phoneNumber: phone };
  const apptWhere = { shopId, OR: [{ clientId }, { clientWhatsApp: phone }] };

  if (!opts.dryRun) {
    await prisma.$transaction(async (tx) => {
      const add = (category: string, recordCount: number) => {
        if (recordCount > 0) deleted.push({ category, recordCount });
      };

      // El contenido de las conversaciones es lo más sensible y lo que menos obligación de
      // conservación tiene. También el guardado solo con el teléfono.
      add('chat_content', (await tx.chatHistory.deleteMany({ where: chatWhere })).count);

      // Bandeja: se borran los mensajes y la conversación queda sin teléfono ni nombre.
      const convs = await tx.whatsAppConversation.findMany({ where: convWhere, select: { id: true } });
      if (convs.length > 0) {
        const ids = convs.map((c) => c.id);
        add('inbox_messages', (await tx.inboxMessage.deleteMany({ where: { shopId, conversationId: { in: ids } } })).count);
        add('assistant_drafts', (await tx.assistantDraft.deleteMany({ where: { shopId, conversationId: { in: ids } } })).count);
        await tx.whatsAppConversation.updateMany({
          where: { id: { in: ids } },
          data: { phoneNumber: anonPhone, contactName: null, stateJson: '{}' },
        });
        add('conversation_identity', convs.length);
      }

      // Las citas sostienen el registro contable: se conservan sin nombre, teléfono ni notas.
      add('appointment_identity', (await tx.appointment.updateMany({
        where: apptWhere,
        data: { clientName: 'Paciente eliminado', clientWhatsApp: anonPhone, notes: null },
      })).count);

      // Programa de la clínica: se olvida qué ficha es la suya, y lo que faltaba por enviar ya
      // no se envía. Su ficha allí es de la clínica, que la borra en su programa.
      const apptIds = (await tx.appointment.findMany({ where: { shopId, clientWhatsApp: anonPhone }, select: { id: true } })).map((a) => a.id);
      await tx.pmsAppointmentLink.deleteMany({ where: { appointmentId: { in: apptIds }, externalId: null } });
      add('pms_patient_ref', (await tx.pmsAppointmentLink.updateMany({
        where: { appointmentId: { in: apptIds }, patientExternalId: { not: null } }, data: { patientExternalId: null },
      })).count);

      // Ofertas de horario, lista de espera y envíos pendientes: nada que conservar, y un
      // envío pendiente seguiría escribiendo a quien pidió que se le olvidara.
      add('slot_offers', (await tx.slotOffer.deleteMany({ where: { shopId, clientId } })).count);
      add('waitlist', (await tx.waitlistEntry.deleteMany({ where: { shopId, clientId } })).count);
      add('outbox', (await tx.outboxMessage.deleteMany({ where: { shopId, recipient: phone } })).count);

      // Registro técnico del asistente: se conservan las métricas, sin teléfono ni textos.
      add('tool_call_content', (await tx.toolCall.updateMany({
        where: { shopId, phoneNumber: phone },
        data: { phoneNumber: null, inputPreview: null, outputPreview: null },
      })).count);

      // Los datos identificativos se anonimizan en vez de borrar la fila: las citas pasadas
      // sostienen el registro contable que sí hay que conservar, y borrar el cliente las
      // dejaría huérfanas o arrastraría las facturas con él.
      await tx.client.update({
        where: { id: clientId },
        data: {
          name: null,
          email: null,
          phoneNumber: anonPhone,
          notes: null,
          preferences: null,
          preferredContact: null,
          isActive: false,
        },
      });
      add('identity', 1);
    });
  } else {
    const chats = await prisma.chatHistory.count({ where: chatWhere });
    if (chats > 0) deleted.push({ category: 'chat_content', recordCount: chats });
    deleted.push({ category: 'identity', recordCount: 1 });
  }

  return {
    // La distinción que sostiene todo el módulo.
    status: retained.length > 0 ? 'partially_retained' : 'completed',
    deleted,
    retained,
    executedAt: now,
  };
}

/** Cuenta los registros de una categoría que quedarían retenidos. */
async function countRetained(
  prisma: PrismaClient,
  ctx: SubjectContext,
  clientId: string,
  category: RetentionCategory,
): Promise<number> {
  switch (category) {
    case 'invoices':
      // Las citas completadas con cobro sostienen el registro económico.
      return prisma.appointment.count({
        where: {
          clientId, shopId: ctx.shopId,
          status: 'COMPLETED',
          paidAmountMinor: { not: null },
        },
      });

    case 'consent_events':
      return prisma.consentEvent.count({ where: { clientId, shopId: ctx.shopId } });

    case 'audit_events':
      // Aún no hay tabla de auditoría por paciente; se declara 0 en vez de inventar un
      // número. Cuando exista, esta rama la contará.
      return 0;

    default:
      return 0;
  }
}

/**
 * ¿Puede afirmarse que la solicitud está completada?
 *
 * Existe como función propia para que la comprobación sea explícita allí donde se comunica
 * al paciente, y no dependa de que quien escriba la respuesta se acuerde.
 */
export function canClaimFullErasure(receipt: ErasureReceipt): boolean {
  return receipt.status === 'completed' && receipt.retained.length === 0;
}
