/**
 * Métricas de resultado (T42).
 *
 * Este módulo produce los números que deciden si una clínica renueva. Está escrito
 * asumiendo que alguien los va a comparar con su caja, y que cuando no cuadren la culpa
 * será nuestra.
 *
 * ## Descriptivo, no causal
 *
 * El plan lo pide expresamente: «diferenciar atribución descriptiva de causalidad». Estos
 * números dicen **qué pasó**, no **qué lo causó**. Que las citas subieran el mes que se
 * activaron los recordatorios no demuestra que fueran los recordatorios: pudo ser la
 * temporada, una campaña o una recepcionista nueva.
 *
 * Por eso cada resultado lleva `interpretation: 'descriptive'` y ningún nombre de campo
 * sugiere causa. No hay `revenueGenerated` ni `appointmentsSaved`: hay `paymentsCollected`
 * y `attendanceRate`. La diferencia no es cosmética — «generado» es una afirmación causal
 * que no podemos sostener, y si la clínica toma una decisión creyéndola, se la hemos hecho
 * tomar con un dato que no teníamos.
 *
 * Demostrar causa exige el estudio de T44 con cohortes y línea base. Hasta entonces, esto
 * describe.
 *
 * ## Coste incompleto se dice
 *
 * Si algún evento del periodo no tiene coste imputado, el resultado sale con
 * `costComplete: false` y el número de eventos sin coste. El plan lo exige: «coste
 * desconocido se muestra incompleto […], nunca consumo cero silencioso». Un coste por
 * atención calculado sobre la mitad de los costes parece la mitad de lo que es.
 *
 * ## Los eventos corregidos no cuentan
 *
 * Un cobro reembolsado sigue existiendo, pero no suma. Todas las consultas filtran
 * `correctedAt: null`.
 */

import type { PrismaClient } from '@prisma/client';
import { costNote, type CostNote } from './costs';

export interface MetricsWindow {
  from: Date;
  /** Exclusivo. Un rango con ambos extremos incluidos cuenta dos veces en los bordes. */
  to: Date;
}

export interface OutcomeMetrics {
  /** Siempre `'descriptive'`. Ver la nota de cabecera. */
  interpretation: 'descriptive';
  window: MetricsWindow;

  requests: number;
  interventions: number;
  bookings: number;
  attendances: number;

  /**
   * Citas atendidas sobre reservas, entre 0 y 1. `null` si no hubo reservas: dividir entre
   * cero daría `NaN`, y un panel que muestra «NaN%» hace dudar de todo lo demás.
   */
  attendanceRate: number | null;

  /**
   * Reservas sobre solicitudes. `null` sin solicitudes, y también si hay más reservas que
   * solicitudes: muchas citas se reservan sin abrir una, y un 10.250 % no significa nada.
   */
  bookingRate: number | null;

  /** Cobrado en el periodo, en unidades menores. Solo cobros reales. */
  paymentsCollectedMinor: number;
  currency: string | null;

  /** Coste variable imputado, en unidades menores. */
  costMinor: number;
  /**
   * ¿Se conoce el coste de todos los eventos?
   *
   * `false` significa que `costMinor` es un **suelo**, no el coste real.
   */
  costComplete: boolean;
  eventsMissingCost: number;

  /**
   * Coste por atención resuelta. `null` si no hay atenciones o si el coste está
   * incompleto: publicar un coste por atención calculado sobre costes parciales es peor
   * que no publicarlo, porque parece preciso.
   */
  costPerResolvedMinor: number | null;

  /**
   * Qué representa el coste.
   *
   * Siempre `estimated`: Meta factura por conversación de 24 h y la factura llega
   * después, así que estas cifras salen de tarifas unitarias declaradas, no de una
   * conciliación. Viaja con las métricas para que la interfaz no tenga que recordarlo —
   * una cifra de coste sin esta advertencia se lee como factura.
   */
  cost: CostNote;
}

/**
 * Métricas de una clínica en un periodo.
 *
 * Por `occurredAt`, no por `createdAt`: registrar hoy un cobro de la semana pasada no debe
 * moverlo de semana. Es la diferencia entre un informe que cuadra con la caja y uno que no.
 */
export async function computeOutcomeMetrics(
  prisma: PrismaClient,
  ctx: { shopId: string },
  window: MetricsWindow,
): Promise<OutcomeMetrics> {
  const base = {
    shopId: ctx.shopId,
    occurredAt: { gte: window.from, lt: window.to },
    // Un evento corregido existe, pero no cuenta.
    correctedAt: null,
  };

  const [porTipo, cobros, costes, sinCoste] = await Promise.all([
    prisma.outcomeEvent.groupBy({
      by: ['kind'],
      where: base,
      _count: { _all: true },
    }),
    prisma.outcomeEvent.findMany({
      where: { ...base, kind: 'payment' },
      select: { amountMinor: true, currency: true },
    }),
    prisma.outcomeEvent.aggregate({
      where: { ...base, costMinor: { not: null } },
      _sum: { costMinor: true },
    }),
    prisma.outcomeEvent.count({ where: { ...base, costMinor: null } }),
  ]);

  const cuenta = (k: string) =>
    porTipo.find((r) => r.kind === k)?._count._all ?? 0;

  const requests = cuenta('request');
  const interventions = cuenta('intervention');
  const bookings = cuenta('booking');
  const attendances = cuenta('attendance');

  // Las monedas no se mezclan. Si una clínica tuviera eventos en dos, sumarlas daría un
  // número sin significado; se informa la única que hay, o ninguna.
  const monedas = new Set(cobros.map((c) => c.currency).filter(Boolean));
  const currency = monedas.size === 1 ? [...monedas][0]! : null;

  const paymentsCollectedMinor =
    monedas.size <= 1
      ? cobros.reduce((s, c) => s + (c.amountMinor ?? 0), 0)
      : 0;

  const costMinor = costes._sum.costMinor ?? 0;
  const costComplete = sinCoste === 0;

  return {
    interpretation: 'descriptive',
    window,
    requests,
    interventions,
    bookings,
    attendances,
    attendanceRate: bookings > 0 ? attendances / bookings : null,
    bookingRate: requests > 0 && bookings <= requests ? bookings / requests : null,
    paymentsCollectedMinor,
    currency,
    costMinor,
    costComplete,
    eventsMissingCost: sinCoste,
    // Con el coste incompleto no se publica: parecería preciso siendo un suelo.
    costPerResolvedMinor:
      costComplete && attendances > 0 ? Math.round(costMinor / attendances) : null,
    cost: costNote(),
  };
}

/**
 * Agregado para exportar.
 *
 * **Sin datos de pacientes.** Solo recuentos e importes: ni nombres, ni teléfonos, ni
 * servicios, ni motivos de consulta. El plan lo prohíbe expresamente —«no mandar
 * diagnósticos, procedimientos o listas de pacientes a publicidad»— y la forma de
 * cumplirlo es que la función que exporta **no tenga acceso a eso**, no que quien la use
 * se acuerde de filtrarlo.
 *
 * Un servicio de una clínica de salud es un dato sensible: «fisioterapia de suelo pélvico»
 * dice más de lo que parece.
 */
export interface ExportableAggregate {
  interpretation: 'descriptive';
  from: string;
  to: string;
  requests: number;
  interventions: number;
  bookings: number;
  attendances: number;
  attendanceRate: number | null;
  paymentsCollectedMinor: number;
  currency: string | null;
  costMinor: number;
  costComplete: boolean;
  /** Siempre `estimated`. Ver `OutcomeMetrics.cost`. */
  costBasis: CostNote['basis'];
}

export function toExportableAggregate(m: OutcomeMetrics): ExportableAggregate {
  return {
    interpretation: 'descriptive',
    from: m.window.from.toISOString(),
    to: m.window.to.toISOString(),
    requests: m.requests,
    interventions: m.interventions,
    bookings: m.bookings,
    attendances: m.attendances,
    attendanceRate: m.attendanceRate,
    paymentsCollectedMinor: m.paymentsCollectedMinor,
    currency: m.currency,
    costMinor: m.costMinor,
    costComplete: m.costComplete,
    // Viaja con el export: un agregado que sale de la aplicación acaba en una hoja de
    // cálculo donde nadie recuerda de dónde salió el número.
    costBasis: m.cost.basis,
  };
}
