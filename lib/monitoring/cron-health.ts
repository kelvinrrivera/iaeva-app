/**
 * Salud de los trabajos programados (T29, MSG-05).
 *
 * DEF-015 hizo que un cron fallido **fallara de forma visible** en vez de salir en verde.
 * Pero quedó un hueco que el propio plan señala: «Cron falla o **nunca corre** → Monitor
 * detecta ausencia/error».
 *
 * Un fallo produce una fila con `status: 'failed'`. **La ausencia no produce nada**: si
 * GitHub Actions se salta un ciclo —y no es un reloj preciso, puede posponer ejecuciones
 * bajo carga—, o si alguien desactiva el workflow, no hay ningún registro que mirar. El
 * silencio se parece demasiado a que todo va bien.
 *
 * Este módulo evalúa lo contrario: **cuándo se esperaba una ejecución y no la hubo**.
 *
 * Diseño deliberado: no compara con el cron literal, sino con una **ventana de tolerancia**
 * por trabajo. Exigir puntualidad a GitHub Actions produciría alarmas constantes, y una
 * alarma que suena siempre acaba ignorada — que es el modo en que un sistema de
 * monitorización deja de servir.
 */

/** Trabajos vigilados y cada cuánto se esperan. */
export interface MonitoredJob {
  name: string;
  /** Periodo esperado entre ejecuciones. */
  expectedIntervalMinutes: number;
  /**
   * Margen antes de alertar. Cubre el retraso normal del planificador sin generar ruido.
   */
  graceMinutes: number;
}

export const MONITORED_JOBS: MonitoredJob[] = [
  // Los recordatorios son el trabajo cuyo silencio más daña: un ciclo perdido son
  // pacientes que no reciben aviso de su cita.
  { name: 'reminders', expectedIntervalMinutes: 30, graceMinutes: 30 },
  { name: 'resume-bot', expectedIntervalMinutes: 15, graceMinutes: 20 },
  { name: 'gap-fill', expectedIntervalMinutes: 5, graceMinutes: 15 },
  // Si calla, el asistente puede dar citas encima de lo apuntado en Google.
  { name: 'google-calendar', expectedIntervalMinutes: 5, graceMinutes: 15 },
  // Lo mismo con Dentalink y Medilink.
  { name: 'pms-sync', expectedIntervalMinutes: 5, graceMinutes: 15 },
  { name: 'recall', expectedIntervalMinutes: 60, graceMinutes: 60 },
  { name: 'owner-digest', expectedIntervalMinutes: 720, graceMinutes: 120 },
  { name: 'expire-memberships', expectedIntervalMinutes: 1440, graceMinutes: 180 },
  { name: 'refresh-meta-tokens', expectedIntervalMinutes: 1440, graceMinutes: 180 },
  { name: 'downgrade-grace-expired', expectedIntervalMinutes: 1440, graceMinutes: 180 },
  { name: 'whatsapp-health', expectedIntervalMinutes: 360, graceMinutes: 90 },
  // T15: si este calla, los mensajes se acumulan en la cola sin salir y nadie lo nota,
  // porque encolar sigue funcionando.
  { name: 'dispatch-outbox', expectedIntervalMinutes: 5, graceMinutes: 15 },
  { name: 'followups', expectedIntervalMinutes: 30, graceMinutes: 30 },
];

/**
 * Trabajos que hay que vigilar ahora. `pms-sync` solo cuenta si alguna clínica tiene su
 * programa conectado: sin ninguna, no se activa y su silencio no es un problema.
 */
export function jobsToWatch(activePmsConnections: number): MonitoredJob[] {
  return MONITORED_JOBS.filter((j) => j.name !== 'pms-sync' || activePmsConnections > 0);
}

export type JobHealthStatus =
  | 'ok'
  | 'never_run'       // no hay ninguna ejecución registrada
  | 'overdue'         // debería haber corrido y no lo ha hecho
  | 'failing'         // la última ejecución falló
  | 'degraded'        // la última terminó con errores parciales
  | 'stuck';          // quedó en 'running' mucho más de lo previsto

export interface JobHealth {
  name: string;
  status: JobHealthStatus;
  lastRunAt: Date | null;
  minutesSinceLastRun: number | null;
  detail: string;
}

export interface LastRunInfo {
  startedAt: Date;
  finishedAt: Date | null;
  status: string;
  itemsErrors: number;
}

/**
 * Evalúa la salud de un trabajo a partir de su última ejecución.
 *
 * `null` significa que **nunca ha corrido**, que no es lo mismo que «va bien»: es
 * precisamente el caso que un panel basado solo en fallos no muestra.
 */
export function evaluateJobHealth(
  job: MonitoredJob,
  lastRun: LastRunInfo | null,
  now: Date = new Date(),
): JobHealth {
  if (!lastRun) {
    return {
      name: job.name,
      status: 'never_run',
      lastRunAt: null,
      minutesSinceLastRun: null,
      detail: 'Sin ninguna ejecución registrada. El trabajo puede no estar configurado.',
    };
  }

  const minutes = Math.floor((now.getTime() - lastRun.startedAt.getTime()) / 60_000);
  const limit = job.expectedIntervalMinutes + job.graceMinutes;

  // Quedó en marcha mucho más de lo previsto: probablemente el proceso murió sin cerrar
  // la fila. Contarlo como «corrió» ocultaría que no terminó.
  if (!lastRun.finishedAt && minutes > limit) {
    return {
      name: job.name,
      status: 'stuck',
      lastRunAt: lastRun.startedAt,
      minutesSinceLastRun: minutes,
      detail: `Empezó hace ${minutes} min y no consta que terminara.`,
    };
  }

  // La ausencia se evalúa ANTES que el resultado: un trabajo que terminó bien hace tres
  // días sigue siendo un problema si debía correr cada 30 minutos.
  if (minutes > limit) {
    return {
      name: job.name,
      status: 'overdue',
      lastRunAt: lastRun.startedAt,
      minutesSinceLastRun: minutes,
      detail: `Última ejecución hace ${minutes} min; se esperaba cada ${job.expectedIntervalMinutes} min.`,
    };
  }

  if (lastRun.status === 'failed') {
    return {
      name: job.name,
      status: 'failing',
      lastRunAt: lastRun.startedAt,
      minutesSinceLastRun: minutes,
      detail: 'La última ejecución falló.',
    };
  }

  if (lastRun.status === 'partial' || lastRun.itemsErrors > 0) {
    return {
      name: job.name,
      status: 'degraded',
      lastRunAt: lastRun.startedAt,
      minutesSinceLastRun: minutes,
      detail: `La última ejecución terminó con ${lastRun.itemsErrors} error(es).`,
    };
  }

  return {
    name: job.name,
    status: 'ok',
    lastRunAt: lastRun.startedAt,
    minutesSinceLastRun: minutes,
    detail: 'Al día.',
  };
}

/** ¿Este estado requiere intervención? */
export function requiresAttention(status: JobHealthStatus): boolean {
  return status !== 'ok';
}

/**
 * Resume la salud del conjunto.
 *
 * `healthy` es `false` si **cualquier** trabajo requiere atención. No se promedia: que
 * seis de siete vayan bien no compensa que los recordatorios lleven dos días sin correr.
 */
export function summariseHealth(jobs: JobHealth[]): {
  healthy: boolean;
  attention: JobHealth[];
} {
  const attention = jobs.filter((j) => requiresAttention(j.status));
  return { healthy: attention.length === 0, attention };
}
