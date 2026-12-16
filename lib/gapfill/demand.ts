/**
 * Perfil de demanda: qué tramos de la semana se llenan solos y cuáles cuesta llenar.
 *
 * El optimizador de horarios lo usa para ofrecer primero los tramos difíciles cuando el
 * paciente no pidió una hora concreta. Las horas punta se venden solas; si el asistente
 * las ofrece primero, la agenda se llena por arriba y deja huecos en las horas flojas.
 *
 * La demanda se mide con las citas de los últimos 90 días de la clínica, agrupadas por
 * día de la semana y hora en la zona de la clínica. Con poco historial se usa una regla
 * fija: las horas fuera de la franja típica de mañana y de tarde son las difíciles.
 */

type Db = {
  appointment: {
    findMany(args: unknown): Promise<Array<{ startTime: Date }>>;
  };
};

/** Clave «día de la semana (0 = domingo) : hora». */
export type DemandProfile = {
  /** Citas por tramo. Vacío = sin historial suficiente. */
  counts: Map<string, number>;
  /** El tramo con más citas, para normalizar. */
  max: number;
  /** Citas usadas para construir el perfil. */
  sample: number;
};

/** Por debajo de esto el historial no dice nada fiable y se usa la regla fija. */
export const MIN_SAMPLE = 40;
/** Extra máximo para el tramo más difícil. Comparable al +30 de «pegado a otra cita». */
export const MAX_BONUS = 20;
const WINDOW_DAYS = 90;
const CACHE_MS = 6 * 3_600_000;

const key = (weekday: number, hour: number) => `${weekday}:${hour}`;

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Día de la semana y hora de un instante en la zona de la clínica. */
export function zonedWeekdayHour(at: Date, timeZone: string): { weekday: number; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
  const hr = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  return { weekday: WEEKDAY[wd] ?? 0, hour: hr % 24 };
}

/** Construye el perfil a partir de las horas de inicio. Pura. */
export function buildDemandProfile(starts: Date[], timeZone: string): DemandProfile {
  const counts = new Map<string, number>();
  for (const s of starts) {
    const { weekday, hour } = zonedWeekdayHour(s, timeZone);
    const k = key(weekday, hour);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let max = 0;
  for (const v of counts.values()) max = Math.max(max, v);
  return { counts, max, sample: starts.length };
}

/** Regla fija sin historial: franja de 9 a 11 y de 14 a 17 = horas que se llenan solas. */
export function isTypicalPeakHour(hour: number): boolean {
  return (hour >= 9 && hour < 11) || (hour >= 14 && hour < 17);
}

/**
 * Extra de puntuación por ser un tramo difícil de llenar (0..MAX_BONUS).
 *
 * Con historial: inverso a lo lleno que suele estar ese tramo respecto al más lleno.
 * Sin historial: la mitad del máximo para las horas fuera de la franja típica.
 */
export function hardToFillBonus(profile: DemandProfile | null, weekday: number, hour: number): number {
  if (!profile || profile.sample < MIN_SAMPLE || profile.max === 0) {
    return isTypicalPeakHour(hour) ? 0 : Math.round(MAX_BONUS / 2);
  }
  const share = (profile.counts.get(key(weekday, hour)) ?? 0) / profile.max;
  return Math.round(MAX_BONUS * (1 - share));
}

const cache = new Map<string, { at: number; profile: DemandProfile }>();

/** Perfil de la clínica, con caché en memoria de 6 h. Nunca lanza: sin datos devuelve null. */
export async function loadDemandProfile(db: Db, shopId: string, timeZone: string, now = new Date()): Promise<DemandProfile | null> {
  const hit = cache.get(shopId);
  if (hit && now.getTime() - hit.at < CACHE_MS) return hit.profile;
  try {
    const rows = await db.appointment.findMany({
      where: {
        shopId,
        status: { notIn: ['CANCELLED'] },
        startTime: { gte: new Date(now.getTime() - WINDOW_DAYS * 86_400_000), lt: now },
      },
      select: { startTime: true },
      take: 5000,
    });
    const profile = buildDemandProfile(rows.map((r) => new Date(r.startTime)), timeZone);
    cache.set(shopId, { at: now.getTime(), profile });
    return profile;
  } catch {
    return null;
  }
}

/** Solo para tests. */
export function clearDemandCache() {
  cache.clear();
}
