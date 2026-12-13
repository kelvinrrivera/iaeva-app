/**
 * Sala de espera: turnos del día sobre las citas.
 *
 * Una cita pasa por: Por llegar → En sala (`arrivedAt`) → En consulta (`IN_PROGRESS`,
 * `calledAt`) → Atendida (`COMPLETED`) o No vino (`NO_SHOW`). No hay entidad aparte:
 * la sala de espera es otra forma de ver las citas de hoy, así que lo que se marca
 * aquí se ve en la agenda y cuenta en las estadísticas.
 */

export type WaitingRoomAction = "arrive" | "unarrive" | "call" | "recall" | "complete" | "no_show";

export const WAITING_ROOM_ACTIONS: readonly WaitingRoomAction[] = [
  "arrive", "unarrive", "call", "recall", "complete", "no_show",
];

export type WaitingStage = "expected" | "waiting" | "in_consult" | "done" | "no_show" | "cancelled";

interface StageInput {
  status: string;
  arrivedAt: Date | string | null;
}

export function stageOf(a: StageInput): WaitingStage {
  switch (a.status) {
    case "IN_PROGRESS": return "in_consult";
    case "COMPLETED": return "done";
    case "NO_SHOW": return "no_show";
    case "CANCELLED": return "cancelled";
    default: return a.arrivedAt ? "waiting" : "expected";
  }
}

interface ActionInput {
  status: string;
  arrivedAt: Date | null;
}

export type ActionResult =
  | { ok: true; data: { status?: string; arrivedAt?: Date | null; calledAt?: Date | null } }
  | { ok: false; error: string };

/**
 * Traduce una acción de recepción a los campos que cambian. Las horas las pone el
 * servidor: el reloj del ordenador de recepción no es fiable.
 */
export function applyWaitingRoomAction(
  action: WaitingRoomAction,
  current: ActionInput,
  now: Date,
): ActionResult {
  const stage = stageOf(current);
  if (stage === "cancelled") return { ok: false, error: "La cita está cancelada" };

  switch (action) {
    case "arrive":
      if (stage !== "expected" && stage !== "no_show") {
        return { ok: false, error: "El paciente ya consta como llegado" };
      }
      // Marcar llegada a quien se dio por ausente lo devuelve a la espera.
      return {
        ok: true,
        data: { arrivedAt: now, ...(stage === "no_show" ? { status: "CONFIRMED" } : {}) },
      };
    case "unarrive":
      if (stage !== "waiting") return { ok: false, error: "El paciente no está en sala" };
      return { ok: true, data: { arrivedAt: null } };
    case "call":
      if (stage === "done") return { ok: false, error: "La cita ya está atendida" };
      return {
        ok: true,
        data: {
          status: "IN_PROGRESS",
          calledAt: now,
          ...(current.arrivedAt ? {} : { arrivedAt: now }),
        },
      };
    case "recall":
      if (stage !== "in_consult") return { ok: false, error: "El paciente no ha sido llamado" };
      return { ok: true, data: { calledAt: now } };
    case "complete":
      return { ok: true, data: { status: "COMPLETED" } };
    case "no_show":
      if (stage === "in_consult" || stage === "done") {
        return { ok: false, error: "El paciente ya fue atendido" };
      }
      return { ok: true, data: { status: "NO_SHOW", arrivedAt: null } };
  }
}

/** Desfase (ms) de una zona horaria respecto a UTC en un instante dado. */
function tzOffsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

function zonedMidnight(y: number, m: number, d: number, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - tzOffsetMs(new Date(guess), timeZone);
  // Segundo paso por si entre medias hay un cambio de hora.
  t = guess - tzOffsetMs(new Date(t), timeZone);
  return new Date(t);
}

/**
 * Inicio y fin (exclusivo) del día de hoy **en la zona de la clínica**. En el servidor
 * el reloj está en UTC: con `startOfDay` la sala se vaciaba a las 8 p. m. en RD.
 */
export function dayBoundsInTimeZone(now: Date, timeZone: string): { start: Date; end: Date } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const y = n("year"), m = n("month"), d = n("day");
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return {
    start: zonedMidnight(y, m, d, timeZone),
    end: zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), timeZone),
  };
}

/**
 * Nombre para la pantalla de la sala, que ven todos los presentes: nombre y la
 * inicial del primer apellido: «Ana María Pérez Gómez» → «Ana P.».
 */
export function publicName(full: string): string {
  const words = full.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "Paciente";
  const first = words[0];
  if (words.length === 1) return first;
  // Con tres o más palabras, la segunda suele ser segundo nombre: se usa la penúltima
  // como apellido si hay cuatro, y la última si hay dos o tres.
  const surname = words.length >= 4 ? words[words.length - 2] : words[words.length - 1];
  return `${first} ${surname.charAt(0).toLocaleUpperCase("es")}.`;
}

/** Minutos enteros entre dos instantes, nunca negativos. */
export function minutesBetween(from: Date | string, to: Date | string): number {
  return Math.max(0, Math.floor((new Date(to).getTime() - new Date(from).getTime()) / 60000));
}
