/**
 * Resumen de traspaso (T37).
 *
 * Cuando una persona recoge una conversación, necesita saber en treinta segundos qué pasó
 * antes. El plan acota exactamente qué debe contener: «resumen mínimo con hechos
 * confirmados, solicitud, pendientes e idioma preferido; restringir visibilidad por rol.
 * **No incluir diagnósticos inferidos**».
 *
 * ## Por qué el resumen no lo escribe el modelo
 *
 * Un resumen generado es una interpretación. Ante un historial donde el paciente menciona
 * un síntoma, un modelo tiende a sintetizarlo —«paciente con posible infección
 * respiratoria»— y eso es exactamente un diagnóstico inferido: nadie lo ha dicho, aparece
 * en el panel con el aspecto de un hecho, y la recepcionista lo lee como tal.
 *
 * Así que este módulo **no genera texto**. Compone campos que ya existen en la base:
 * quién es, qué pidió, qué queda pendiente, en qué idioma escribe. Los hechos se citan;
 * no se resumen.
 *
 * ## Visibilidad por rol
 *
 * El plan pide restringirla. Quien atiende la recepción necesita agenda y contacto; no
 * necesita, por ejemplo, las notas internas de otro profesional. Un resumen es
 * precisamente el sitio donde ese dato se filtra sin que nadie lo decida, porque «es solo
 * contexto».
 */

import type { PrismaClient } from '@prisma/client';

/** Roles con acceso al resumen, de menor a mayor alcance. */
export type BriefingRole = 'reception' | 'professional' | 'owner';

export interface BriefingFact {
  /** Etiqueta administrativa. Nunca una valoración. */
  label: string;
  value: string;
}

export interface HandoffBriefing {
  /** Nombre tal y como está registrado. */
  clientName: string | null;
  /** Teléfono, visible solo para quien puede contactar. */
  phoneNumber: string | null;
  /**
   * Idioma en que escribe el paciente, **solo si se registró explícitamente**.
   *
   * Hoy no se almacena en ninguna parte, así que es `null` salvo que quien llame lo
   * aporte. Deliberadamente no se deriva del nombre ni del prefijo telefónico: el país de
   * una línea no dice en qué idioma prefiere que le hablen, y deducirlo del nombre es
   * justo el estereotipo que hay que evitar. Es mejor que quien atiende lea «no consta» y
   * lo pregunte.
   */
  preferredLanguage: string | null;
  /** Qué pidió, en sus palabras o como acción registrada. */
  request: string | null;
  /** Hechos confirmados: citas, servicios, fechas. */
  confirmedFacts: BriefingFact[];
  /** Qué queda por hacer. */
  pending: string[];
  /** Motivo administrativo del traspaso. */
  reasonCode: string | null;
  /**
   * Campos omitidos por el rol de quien lo mira. Se declaran para que quien atiende sepa
   * que hay información que no está viendo, en lugar de creer que no existe.
   */
  redactedForRole: string[];
}

/**
 * Qué ve cada rol. La ausencia de una clave significa que no la ve.
 *
 * Los conjuntos son distintos a propósito. Si los tres roles vieran lo mismo, la
 * restricción existiría solo en el nombre de la función y cualquier prueba sobre ella
 * pasaría sin comprobar nada.
 *
 * El criterio es qué necesita cada uno para hacer su trabajo:
 *
 *  - **recepción** agenda y contacta: necesita teléfono, cita y pendientes;
 *  - **profesional** atiende: necesita el contexto administrativo, pero el teléfono
 *    directo del paciente no le hace falta para saber qué pasó antes, y es el dato que más
 *    fácilmente sale de la clínica;
 *  - **propietario** responde de la cuenta: lo ve todo.
 */
const ALL_FIELDS = [
  'clientName', 'phoneNumber', 'preferredLanguage',
  'request', 'confirmedFacts', 'pending', 'reasonCode',
] as const;

const VISIBILITY: Record<BriefingRole, Set<string>> = {
  reception: new Set(ALL_FIELDS),
  professional: new Set(ALL_FIELDS.filter((f) => f !== 'phoneNumber')),
  owner: new Set(ALL_FIELDS),
};

/**
 * Palabras que delatan una valoración en vez de un hecho.
 *
 * Esto no filtra lo que escribe el paciente —sus palabras son un hecho: él lo dijo—, sino
 * lo que el sistema añadiría por su cuenta al componer `pending` o `request` desde un
 * campo que alguien rellenó libremente.
 */
const INFERENCE_MARKERS = [
  'posible ', 'probable', 'parece ', 'sospecha', 'compatible con',
  'cuadro de', 'diagnost', 'sugiere ',
];

/** ¿Este texto suena a interpretación clínica y no a dato administrativo? */
export function looksInferred(text: string): boolean {
  const t = text.toLowerCase();
  return INFERENCE_MARKERS.some((m) => t.includes(m));
}

export interface BriefingSource {
  clientName: string | null;
  phoneNumber: string | null;
  preferredLanguage: string | null;
  /** Última petición registrada del paciente, literal. */
  request: string | null;
  confirmedFacts: BriefingFact[];
  pending: string[];
  reasonCode: string | null;
}

/**
 * Compone el resumen aplicando el rol.
 *
 * Función pura: recibe los datos ya leídos. Así se puede probar la política de visibilidad
 * y el filtro de inferencias sin base de datos, y el fallo de un caso no depende de que el
 * fixture tenga la forma correcta.
 */
export function composeBriefing(
  source: BriefingSource,
  role: BriefingRole,
): HandoffBriefing {
  const visible = VISIBILITY[role] ?? VISIBILITY.reception;
  const redacted: string[] = [];

  const show = <T>(key: string, value: T, empty: T): T => {
    if (visible.has(key)) return value;
    redacted.push(key);
    return empty;
  };

  // Un texto con marcas de inferencia se descarta en vez de mostrarse: entre no dar
  // contexto y dar un contexto que parece un diagnóstico, lo segundo es peor.
  const safeRequest =
    source.request && !looksInferred(source.request) ? source.request : null;

  const safePending = source.pending.filter((p) => !looksInferred(p));
  const safeFacts = source.confirmedFacts.filter((f) => !looksInferred(f.value));

  return {
    clientName: show('clientName', source.clientName, null),
    phoneNumber: show('phoneNumber', source.phoneNumber, null),
    preferredLanguage: show('preferredLanguage', source.preferredLanguage, null),
    request: show('request', safeRequest, null),
    confirmedFacts: show('confirmedFacts', safeFacts, [] as BriefingFact[]),
    pending: show('pending', safePending, [] as string[]),
    reasonCode: show('reasonCode', source.reasonCode, null),
    redactedForRole: redacted,
  };
}

/**
 * Lee de la base los hechos del traspaso y compone el resumen.
 *
 * Todas las consultas van filtradas por `shopId`. Un resumen es un sitio cómodo para
 * filtrar datos de otro tenant sin darse cuenta, porque parece «solo lectura».
 */
export async function buildBriefing(
  prisma: PrismaClient,
  ctx: { shopId: string; role: BriefingRole },
  taskId: string,
  opts: { now?: Date } = {},
): Promise<HandoffBriefing | null> {
  const task = await prisma.handoffTask.findFirst({
    where: { id: taskId, shopId: ctx.shopId },
    select: {
      clientId: true,
      conversationId: true,
      caseId: true,
      reasonCode: true,
    },
  });

  if (!task) return null;

  const now = opts.now ?? new Date();

  const client = task.clientId
    ? await prisma.client.findFirst({
        where: { id: task.clientId, shopId: ctx.shopId },
        select: { name: true, phoneNumber: true },
      })
    : null;

  // Hechos confirmados: citas futuras registradas. No se infiere nada de ellas.
  const appointments = task.clientId
    ? await prisma.appointment.findMany({
        where: {
          shopId: ctx.shopId,
          clientId: task.clientId,
          startTime: { gte: now },
          status: { notIn: ['CANCELLED', 'NO_SHOW'] },
        },
        orderBy: { startTime: 'asc' },
        take: 3,
        select: { startTime: true, status: true },
      })
    : [];

  const confirmedFacts: BriefingFact[] = appointments.map((a) => ({
    label: 'Cita registrada',
    value: `${a.startTime.toISOString()} (${a.status})`,
  }));

  // Pendientes: los casos administrativos abiertos, tal y como los escribió quien los abrió.
  const cases = task.clientId
    ? await prisma.administrativeCase.findMany({
        where: {
          shopId: ctx.shopId,
          clientId: task.clientId,
          status: { in: ['open', 'claimed'] },
        },
        select: { nextAction: true, type: true },
        take: 5,
      })
    : [];

  const pending = cases.map((c) => c.nextAction ?? c.type);

  return composeBriefing(
    {
      clientName: client?.name ?? null,
      phoneNumber: client?.phoneNumber ?? null,
      // No consta en el modelo de datos actual; ver la nota del campo.
      preferredLanguage: null,
      request: null,
      confirmedFacts,
      pending,
      reasonCode: task.reasonCode,
    },
    ctx.role,
  );
}
