/**
 * Servicio único de reservas (T10–T12, raíz de DEF-001).
 *
 * 01-ESPECIFICACION §4 exige una «regla única de reservas» y §5 define
 * `createBooking(context, command)` como la única autoridad para crear citas, que
 * «recalcula duración, precio y horario; el cliente no decide estos valores».
 *
 * Antes de este módulo había cuatro puntos insertando en `Appointment`, cada uno con
 * reglas distintas: uno de ellos (`app/api/appointments/route.ts`) **no comprobaba solapes
 * en absoluto**. Que cada vía aplique sus propias reglas es exactamente la causa de que un
 * defecto como DEF-001 pueda existir en una vía y no en otra.
 *
 * Garantías que impone este servicio:
 *
 *  1. **El servidor decide.** Duración y precio salen del catálogo del tenant. `endTime` se
 *     recalcula siempre; lo que mande el cliente se ignora.
 *  2. **Alcance de tenant.** Profesional y servicio deben pertenecer al shop del contexto.
 *     Un identificador de otro tenant devuelve `FORBIDDEN`, sin revelar si existe.
 *  3. **Conflicto como resultado, no como excepción.** El solape devuelve `SLOT_TAKEN`,
 *     apoyándose en la restricción de exclusión de la base de datos (la comprobación
 *     previa sola tiene una ventana de carrera).
 *  4. **Idempotencia.** Repetir la misma `idempotencyKey` devuelve la cita ya creada.
 */

import { saveDemoLead } from '@/lib/leads/store';
import { isGuidedDemo } from '@/lib/public-booking/online';
import type { PrismaClient } from '@prisma/client';
import { isSlotOverlapError, isTransientConcurrencyError } from './errors';
import { toZonedIso, weekdayOf } from '@/lib/time/zoned';
import { recordOutcome } from '@/lib/outcomes/events';
import { OFFICIAL_MESSAGE_COST_MINOR, AGENT_TURN_COST_MINOR } from '@/lib/outcomes/costs';
import { completePmsBooking, preparePmsBooking } from '@/lib/pms/push';

export interface BookingContext {
  /** Tenant activo, resuelto en servidor desde credenciales verificadas. */
  shopId: string;
}

export interface BookingCommand {
  professionalId: string;
  serviceId: string;
  clientName: string;
  /** La cita es para otra persona: no se renombra la ficha de quien escribe. */
  keepClientName?: boolean;
  clientPhone: string;
  startTime: Date;
  /** Opcional. Repetirla devuelve la misma cita en lugar de crear otra. */
  idempotencyKey?: string;
  /** Opcional: sede. Debe pertenecer al mismo tenant si se indica. */
  locationId?: string;
  notes?: string;
  /** Id de la cita en el sistema de gestión de la clínica (API pública). */
  externalId?: string;
  /** Origen de la cita: whatsapp | dashboard | api | web | import. */
  source?: string;
  /**
   * Solo para la API pública: el sistema de gestión de la clínica es la fuente de verdad
   * de su agenda y puede registrar citas fuera del horario que IAEVA conoce (urgencias,
   * horas extra). Los solapes y bloqueos se siguen comprobando.
   */
  skipBusinessHours?: boolean;
  /** Pidió que le avisen si se libera un hueco antes (cola de adelanto, lib/gapfill). */
  advanceOptIn?: boolean;
}

export type BookingFailureCode =
  | 'SLOT_TAKEN'
  | 'INVALID_TIME'
  | 'FORBIDDEN'
  | 'OUTSIDE_BUSINESS_HOURS';

export type BookingResult =
  | { ok: true; appointmentId: string; startsAt: Date; endsAt: Date; reused: boolean }
  | { ok: false; code: BookingFailureCode };

/**
 * Crea una cita aplicando las reglas del dominio.
 *
 * Nunca lanza por un conflicto de negocio: devuelve un `BookingResult`. Un fallo genuino
 * de infraestructura sí se propaga, para no enmascarar incidentes reales como si fueran
 * rechazos de negocio.
 */
export async function createBooking(
  prisma: PrismaClient,
  context: BookingContext,
  command: BookingCommand,
): Promise<BookingResult> {
  // DEF-034: reintento acotado ante interbloqueo.
  //
  // El `upsert` de cliente y el `INSERT` de cita toman locks distintos. Dos peticiones con
  // clientes **distintos** sobre el **mismo hueco** pueden adquirirlos en orden cruzado, y
  // PostgreSQL resuelve matando a una: `deadlock detected`.
  //
  // Eso no es un fallo de negocio ni un incidente —es el mecanismo funcionando— pero se
  // propagaba como excepción, así que una de las dos personas veía un error 500 sobre un
  // hueco que podía estar libre. Reintentar resuelve casi siempre a la primera, porque la
  // transacción rival ya terminó.
  //
  // Tres intentos y se propaga: un deadlock persistente **sí** es un incidente, y
  // reintentar indefinidamente lo escondería.
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await attemptBooking(prisma, context, command);
    } catch (error) {
      if (!isTransientConcurrencyError(error)) throw error;
      lastError = error;
      // Espera creciente y breve: lo justo para que la transacción rival libere.
      await new Promise((r) => setTimeout(r, 10 * (attempt + 1)));
    }
  }

  throw lastError;
}

async function attemptBooking(
  prisma: PrismaClient,
  context: BookingContext,
  command: BookingCommand,
): Promise<BookingResult> {
  const { shopId } = context;

  // --- Validación de tiempo -------------------------------------------------
  if (!(command.startTime instanceof Date) || Number.isNaN(command.startTime.getTime())) {
    return { ok: false, code: 'INVALID_TIME' };
  }

  // --- Idempotencia: ¿ya existe esta reserva? -------------------------------
  // Se comprueba antes de trabajar; la unicidad en base de datos cierra la carrera.
  if (command.idempotencyKey) {
    const existing = await prisma.appointment.findFirst({
      where: { shopId, idempotencyKey: command.idempotencyKey },
    });
    if (existing) {
      return {
        ok: true,
        appointmentId: existing.id,
        startsAt: existing.startTime,
        endsAt: existing.endTime,
        reused: true,
      };
    }
  }

  // --- Alcance de tenant ----------------------------------------------------
  // Ambas consultas filtran por shopId: un recurso de otro tenant simplemente "no existe".
  // Se devuelve FORBIDDEN sin distinguir "no existe" de "es de otro", para no filtrar
  // la existencia de recursos ajenos.
  const [professional, service] = await Promise.all([
    prisma.professional.findFirst({
      where: { id: command.professionalId, shopId },
      select: { id: true, shop: { select: { bookingSlug: true } } },
    }),
    prisma.service.findFirst({
      where: { id: command.serviceId, shopId },
      select: { id: true, duration: true, bufferTime: true },
    }),
  ]);

  if (!professional || !service) return { ok: false, code: 'FORBIDDEN' };

  if (command.locationId) {
    const location = await prisma.location.findFirst({
      where: { id: command.locationId, shopId },
      select: { id: true },
    });
    if (!location) return { ok: false, code: 'FORBIDDEN' };
  }

  // --- El servidor recalcula el horario -------------------------------------
  // La duración viene del catálogo, nunca del comando: un cliente no puede pedir una
  // cita de 5 minutos para un servicio de 45 y ocupar menos agenda de la que consume.
  if (!Number.isFinite(service.duration) || service.duration <= 0) {
    return { ok: false, code: 'INVALID_TIME' };
  }
  const startsAt = command.startTime;
  // El buffer ocupa agenda aunque no sea atención: si no se reserva, la cita siguiente
  // puede pisarlo. `slot-optimizer` ya lo suma al ofrecer huecos, así que reservarlo aquí
  // mantiene coherentes lo ofrecido y lo aceptado.
  const occupiedMinutes = service.duration + (service.bufferTime ?? 0);
  const endsAt = new Date(startsAt.getTime() + occupiedMinutes * 60_000);

  // --- Horario laboral (T11) ------------------------------------------------
  const withinHours =
    command.skipBusinessHours ||
    (await isWithinBusinessHours(prisma, {
      shopId,
      professionalId: professional.id,
      startsAt,
      endsAt,
    }));
  if (!withinHours) return { ok: false, code: 'OUTSIDE_BUSINESS_HOURS' };

  // --- Bloqueos de agenda (T12) ---------------------------------------------
  // TimeBlock no está cubierto por la restricción de exclusión, que solo compara citas
  // entre sí. Hay una ventana de carrera teórica aquí; es aceptable porque los bloqueos
  // los crea el personal de la clínica, no un flujo concurrente de pacientes.
  const blocked = await hasBlockingOverlap(prisma, {
    shopId,
    professionalId: professional.id,
    startsAt,
    endsAt,
  });
  if (blocked) return { ok: false, code: 'SLOT_TAKEN' };

  // --- Programa de la clínica (Dentalink, Medilink) ---------------------------
  // Si lo tiene conectado, su agenda manda: se mira ahora mismo, no hace cinco minutos.
  // Una cita importada o que trae su propio id ya está apuntada en su sistema.
  const pms = command.source === 'import' || command.externalId ? null : await preparePmsBooking(prisma, {
    shopId, professionalId: professional.id, startsAt, minutes: occupiedMinutes,
  });
  if (pms === 'taken') return { ok: false, code: 'SLOT_TAKEN' };

  // --- Cliente del tenant ---------------------------------------------------
  const client = await prisma.client.upsert({
    where: { shopId_phoneNumber: { shopId, phoneNumber: command.clientPhone } },
    update: command.keepClientName ? {} : { name: command.clientName },
    create: { shopId, phoneNumber: command.clientPhone, name: command.clientName },
    select: { id: true },
  });

  // --- Creación -------------------------------------------------------------
  try {
    const appointment = await prisma.appointment.create({
      data: {
        shopId,
        professionalId: professional.id,
        serviceId: service.id,
        clientId: client.id,
        clientName: command.clientName,
        clientWhatsApp: command.clientPhone,
        locationId: command.locationId,
        notes: command.notes,
        idempotencyKey: command.idempotencyKey,
        externalId: command.externalId,
        source: command.source,
        ...(command.advanceOptIn ? { advanceOptIn: true, advanceOptInAt: new Date() } : {}),
        startTime: startsAt,
        endTime: endsAt,
      },
      select: { id: true, startTime: true, endTime: true },
    });

    // Se la quitaron en el programa entre mirarla y apuntarla: aquí tampoco queda.
    if (pms && (await completePmsBooking(prisma, pms, appointment.id)) === 'taken') {
      await prisma.appointment.delete({ where: { id: appointment.id } });
      return { ok: false, code: 'SLOT_TAKEN' };
    }

    // Evento de resultado (T42): se reservó.
    //
    // **Reservar no es acudir.** Este evento no dice nada sobre si la persona vendrá; la
    // asistencia se registra al marcar la cita como completada, y la diferencia entre
    // ambos números es precisamente lo que mide el producto.
    //
    // No se registra en la rama `reused`: allí la cita ya existía, así que su reserva ya
    // se contó. `recordOutcome` lo absorbería igualmente por idempotencia, pero contar
    // una vez por hecho es más claro que confiar en que el filtro lo deshaga.
    //
    // Fuera de la transacción, pero **esperado** (DEF-046): sin `await`, una función
    // serverless puede terminar antes de que la escritura resuelva y el evento se pierde
    // en silencio. Se absorbe el error, no la espera: un fallo al contabilizar no puede
    // tumbar una reserva ya hecha y confirmada al paciente.
    // Una cita importada la consiguió la clínica antes de llegar aquí: contarla inflaría
    // los resultados del asistente.
    try {
      if (command.source !== 'import') await recordOutcome(prisma, { shopId }, {
        kind: 'booking',
        sourceType: 'appointment',
        sourceId: appointment.id,
        occurredAt: appointment.startTime,
        // Coste estimado de la conversación que produjo la reserva. Declararlo permite
        // calcular el coste por atención; dejarlo nulo marcaría el periodo incompleto.
        costMinor: OFFICIAL_MESSAGE_COST_MINOR + AGENT_TURN_COST_MINOR,
      });
    } catch {
      // La cita ya existe; se pierde la métrica, no el trabajo.
    }

    // Demo guiada de IAEVA: quien reserva, por la vía que sea, entra en /admin/leads.
    if (isGuidedDemo(professional.shop?.bookingSlug)) {
      await saveDemoLead(prisma, {
        phone: command.clientPhone, contactName: command.clientName, source: command.source,
        booking: { appointmentId: appointment.id, startsAt: appointment.startTime },
      }).catch((e) => console.error('[leads] demo sin apuntar', e));
    }

    return {
      ok: true,
      appointmentId: appointment.id,
      startsAt: appointment.startTime,
      endsAt: appointment.endTime,
      reused: false,
    };
  } catch (error) {
    // Solape: la restricción de exclusión hizo su trabajo. Es un resultado de negocio.
    if (isSlotOverlapError(error)) return { ok: false, code: 'SLOT_TAKEN' };

    // Carrera de idempotencia: otra petición con la misma clave ganó entre nuestra
    // comprobación y este insert. El resultado correcto es devolver aquella cita.
    if (command.idempotencyKey && isUniqueViolation(error)) {
      const winner = await prisma.appointment.findFirst({
        where: { shopId, idempotencyKey: command.idempotencyKey },
      });
      if (winner) {
        return {
          ok: true,
          appointmentId: winner.id,
          startsAt: winner.startTime,
          endsAt: winner.endTime,
          reused: true,
        };
      }
    }

    throw error;
  }
}

/** Convierte "HH:mm" a minutos desde medianoche. `null` si el formato no es válido. */
function parseHHmm(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}


/**
 * ¿La cita cabe dentro del horario laboral?
 *
 * Replica la regla de `lib/whatsapp/slot-optimizer.ts`, que es el código que decide qué
 * huecos se ofrecen al paciente:
 *
 *   - `ShopAvailability` define la apertura de la sede ese día de la semana. Sin fila, la
 *     sede está cerrada.
 *   - `Availability` define el turno del profesional y se **interseca** con el de la sede.
 *     Sin fila, se hereda el horario de la sede (una clínica recién configurada solo tiene
 *     horario general y debe poder recibir citas).
 *
 * Las horas se almacenan como "HH:mm" en hora local, así que la comparación se hace en
 * minutos locales del día. Esto hereda la limitación de zona horaria del código actual:
 * no hay huso por sede (pendiente en T24, que introduce la zona IANA por sede).
 */
export async function isWithinBusinessHours(
  prisma: PrismaClient,
  args: { shopId: string; professionalId: string; startsAt: Date; endsAt: Date },
): Promise<boolean> {
  const { shopId, professionalId, startsAt, endsAt } = args;

  // En la hora de la clínica, no en la del servidor (UTC): una cita de las 16:00 en Santo
  // Domingo son las 20:00 UTC, y comparada con un cierre a las 18:00 se rechazaba.
  const tz = (await prisma.shop.findUnique({ where: { id: shopId }, select: { timezone: true } }))
    ?.timezone || 'America/Santo_Domingo';
  const startLocal = toZonedIso(startsAt, tz);
  const endLocal = toZonedIso(endsAt, tz);

  // Una cita que cruza la medianoche nunca cabe en un horario diario.
  if (startLocal.slice(0, 10) !== endLocal.slice(0, 10)) {
    return false;
  }

  const dayOfWeek = weekdayOf(startLocal.slice(0, 10));

  const [shopHours, professionalHours] = await Promise.all([
    prisma.shopAvailability.findFirst({ where: { shopId, dayOfWeek } }),
    prisma.availability.findFirst({ where: { professionalId, dayOfWeek } }),
  ]);

  // Sin horario de sede ese día, la clínica está cerrada.
  if (!shopHours) return false;

  const shopOpen = parseHHmm(shopHours.startTime);
  const shopClose = parseHHmm(shopHours.endTime);
  if (shopOpen === null || shopClose === null) return false;

  const proOpen = professionalHours ? parseHHmm(professionalHours.startTime) : shopOpen;
  const proClose = professionalHours ? parseHHmm(professionalHours.endTime) : shopClose;
  if (proOpen === null || proClose === null) return false;

  const effectiveOpen = Math.max(shopOpen, proOpen);
  const effectiveClose = Math.min(shopClose, proClose);

  const start = Number(startLocal.slice(11, 13)) * 60 + Number(startLocal.slice(14, 16));
  const end = Number(endLocal.slice(11, 13)) * 60 + Number(endLocal.slice(14, 16));

  // Intervalo semiabierto [inicio, fin): terminar justo al cierre es válido.
  return start >= effectiveOpen && end <= effectiveClose && start < end;
}

/**
 * ¿Hay un bloqueo de agenda que solape con la cita?
 *
 * Cubre lo que la restricción de exclusión NO puede ver porque vive en otra tabla:
 * `TimeBlock` (pausas, ausencias y bloqueos del profesional).
 *
 * Solape con intervalo semiabierto: `inicioExistente < finNuevo && finExistente > inicioNuevo`.
 * Tocarse en el borde no es solaparse.
 */
export async function hasBlockingOverlap(
  prisma: PrismaClient,
  args: { shopId: string; professionalId: string; startsAt: Date; endsAt: Date },
): Promise<boolean> {
  const { professionalId, startsAt, endsAt } = args;

  const timeBlock = await prisma.timeBlock.findFirst({
    where: {
      professionalId,
      startTime: { lt: endsAt },
      endTime: { gt: startsAt },
    },
    select: { id: true },
  });

  return Boolean(timeBlock);
}

/** ¿Es una violación de índice único de Prisma/PostgreSQL? */
function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === 'P2002' || e.code === '23505') return true;
  return typeof e.message === 'string' && /unique constraint/i.test(e.message);
}
