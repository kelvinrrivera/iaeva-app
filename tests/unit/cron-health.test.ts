/**
 * T29 / MSG-05 — Detección de ausencia de ejecución.
 *
 * DEF-015 hizo que un cron fallido fallara de forma **visible**. Pero quedaba el caso que
 * el plan señala aparte: «Cron falla o **nunca corre**».
 *
 * La diferencia importa. Un fallo deja una fila con `status: 'failed'` que alguien puede
 * mirar. **La ausencia no deja nada**: si GitHub Actions se salta un ciclo, o alguien
 * desactiva el workflow, el panel de fallos sigue vacío y el silencio se parece demasiado
 * a que todo funciona.
 *
 * Estas pruebas fijan que la ausencia se evalúa **antes** que el resultado: un trabajo que
 * terminó correctamente hace tres días sigue siendo un problema si debía correr cada media
 * hora.
 */

import { describe, it, expect } from 'vitest';
import {
  evaluateJobHealth,
  summariseHealth,
  MONITORED_JOBS,
  jobsToWatch,
  type LastRunInfo,
} from '@/lib/monitoring/cron-health';

const AHORA = new Date('2026-09-22T12:00:00Z');
const hace = (min: number) => new Date(AHORA.getTime() - min * 60_000);

const recordatorios = MONITORED_JOBS.find((j) => j.name === 'reminders')!;

const run = (over: Partial<LastRunInfo> = {}): LastRunInfo => ({
  startedAt: hace(10),
  finishedAt: hace(9),
  status: 'success',
  itemsErrors: 0,
  ...over,
});

describe('ausencia de ejecución', () => {
  it('detecta un trabajo que nunca ha corrido', () => {
    // Un panel basado solo en fallos no muestra esto: no hay nada que mostrar.
    const h = evaluateJobHealth(recordatorios, null, AHORA);
    expect(h.status).toBe('never_run');
  });

  it('detecta un trabajo atrasado aunque su última ejecución fuera correcta', () => {
    // Éste es el caso central: «success» de hace tres días no es salud.
    const h = evaluateJobHealth(recordatorios, run({ startedAt: hace(4320) }), AHORA);
    expect(h.status).toBe('overdue');
    expect(h.detail).toContain('se esperaba cada 30 min');
  });

  it('no alarma dentro del margen de tolerancia', () => {
    // GitHub Actions no es un reloj preciso. Exigir puntualidad produciría alarmas
    // constantes, y una alarma que suena siempre acaba ignorada.
    const h = evaluateJobHealth(recordatorios, run({ startedAt: hace(45) }), AHORA);
    expect(h.status).toBe('ok');
  });

  it('alarma al superar intervalo + margen', () => {
    // 30 + 30 = 60 min de límite.
    expect(evaluateJobHealth(recordatorios, run({ startedAt: hace(61) }), AHORA).status)
      .toBe('overdue');
  });

  it('la ausencia pesa más que el resultado', () => {
    // Atrasado Y fallido: se informa del atraso, que es el problema mayor.
    const h = evaluateJobHealth(
      recordatorios,
      run({ startedAt: hace(4320), status: 'failed' }),
      AHORA,
    );
    expect(h.status).toBe('overdue');
  });
});

describe('ejecución colgada', () => {
  it('detecta un trabajo que empezó y no consta que terminara', () => {
    // El proceso murió sin cerrar la fila. Contarlo como «corrió» ocultaría que no acabó.
    const h = evaluateJobHealth(
      recordatorios,
      run({ startedAt: hace(200), finishedAt: null, status: 'running' }),
      AHORA,
    );
    expect(h.status).toBe('stuck');
  });

  it('no marca como colgado un trabajo recién iniciado', () => {
    const h = evaluateJobHealth(
      recordatorios,
      run({ startedAt: hace(2), finishedAt: null, status: 'running' }),
      AHORA,
    );
    expect(h.status).toBe('ok');
  });
});

describe('resultado de la última ejecución', () => {
  it('marca fallo', () => {
    expect(evaluateJobHealth(recordatorios, run({ status: 'failed' }), AHORA).status)
      .toBe('failing');
  });

  it('marca degradado ante errores parciales', () => {
    const h = evaluateJobHealth(
      recordatorios,
      run({ status: 'partial', itemsErrors: 3 }),
      AHORA,
    );
    expect(h.status).toBe('degraded');
    expect(h.detail).toContain('3 error');
  });

  it('errores con estado success también cuentan como degradado', () => {
    // No basta con mirar `status`: un ciclo puede terminar «bien» y haber perdido envíos.
    expect(evaluateJobHealth(recordatorios, run({ itemsErrors: 1 }), AHORA).status)
      .toBe('degraded');
  });
});

describe('resumen del conjunto', () => {
  it('un solo trabajo en problemas hace insano el conjunto', () => {
    // No se promedia: que seis de siete vayan bien no compensa que los recordatorios
    // lleven dos días sin correr.
    const jobs = [
      evaluateJobHealth(recordatorios, run(), AHORA),
      evaluateJobHealth(recordatorios, null, AHORA),
    ];
    const s = summariseHealth(jobs);
    expect(s.healthy).toBe(false);
    expect(s.attention).toHaveLength(1);
  });

  it('todo al día es sano', () => {
    const s = summariseHealth([evaluateJobHealth(recordatorios, run(), AHORA)]);
    expect(s.healthy).toBe(true);
  });
});

describe('cobertura de trabajos', () => {
  it('vigila los trece cron del repositorio', () => {
    expect(MONITORED_JOBS).toHaveLength(13);
  });

  it('vigila el llenado de huecos: si se para, las ofertas caducadas no pasan al siguiente', () => {
    expect(MONITORED_JOBS.map((j) => j.name)).toContain('gap-fill');
  });

  it('vigila la sincronización con Dentalink y Medilink: si se para, su agenda deja de leerse', () => {
    expect(MONITORED_JOBS.map((j) => j.name)).toContain('pms-sync');
  });

  it('no alerta por esa sincronización mientras ninguna clínica la use', () => {
    expect(jobsToWatch(0).map((j) => j.name)).not.toContain('pms-sync');
    expect(jobsToWatch(0)).toHaveLength(12);
    expect(jobsToWatch(1)).toHaveLength(13);
  });

  it('vigila los workers de cola y seguimientos (T15/T38)', () => {
    // Sin esto, que el despachador deje de correr no produciría ninguna señal: los
    // mensajes se acumularían en la cola y encolar seguiría funcionando.
    const nombres = MONITORED_JOBS.map((j) => j.name);
    expect(nombres).toContain('dispatch-outbox');
    expect(nombres).toContain('followups');
  });

  it('todos declaran intervalo y margen', () => {
    for (const j of MONITORED_JOBS) {
      expect(j.expectedIntervalMinutes).toBeGreaterThan(0);
      expect(j.graceMinutes).toBeGreaterThan(0);
    }
  });
});
