/**
 * T42 — Resultados y coste por atención resuelta.
 *
 * El plan pide probar «numeradores/denominadores sobre fixtures con cancelación, ausencia
 * y reembolso». Los tres están aquí, porque son los tres casos donde un recuento ingenuo
 * da un número mejor que la realidad — y esos números son los que deciden si una clínica
 * renueva.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';
import { recordOutcome, correctOutcome, attachCost } from '@/lib/outcomes/events';
import {
  computeOutcomeMetrics,
  toExportableAggregate,
} from '@/lib/outcomes/metrics';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;

const DESDE = new Date('2026-09-01T00:00:00Z');
const HASTA = new Date('2026-10-01T00:00:00Z');
const DIA = new Date('2026-09-15T10:00:00Z');

const ctxA = () => ({ shopId: shopA });
const ventana = () => ({ from: DESDE, to: HASTA });

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({ data: { name: 'Clínica A' } })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica B' } })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.outcomeEvent.deleteMany({});
});

/** Atajo para registrar sin repetir el contexto en cada línea. */
async function reg(
  kind: 'request' | 'intervention' | 'booking' | 'attendance' | 'payment',
  sourceId: string,
  extra: Partial<Parameters<typeof recordOutcome>[2]> = {},
) {
  return recordOutcome(prisma, ctxA(), {
    kind,
    sourceType: 'appointment',
    sourceId,
    occurredAt: DIA,
    ...extra,
  });
}

describe('T42 — un mensaje repetido no infla el denominador', () => {
  it('el mismo hecho registrado tres veces es un evento', async () => {
    // Un paciente que escribe «¿me la confirmas?» tres veces produce una solicitud.
    const a = await reg('request', 'conv_1');
    const b = await reg('request', 'conv_1');
    const c = await reg('request', 'conv_1');

    expect(a.ok && a.created).toBe(true);
    expect(b.ok && !b.created).toBe(true);
    expect(c.ok && !c.created).toBe(true);

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.requests).toBe(1);
  });

  it('la base impide el duplicado aunque se salte la función', async () => {
    await reg('request', 'conv_1');

    await expect(
      prisma.outcomeEvent.create({
        data: {
          shopId: shopA, kind: 'request', sourceType: 'appointment',
          sourceId: 'conv_1', occurredAt: DIA,
        },
      }),
    ).rejects.toThrow();
  });

  it('el mismo origen con distinto tipo son hechos distintos', async () => {
    await reg('booking', 'appt_1');
    await reg('attendance', 'appt_1');

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.bookings).toBe(1);
    expect(m.attendances).toBe(1);
  });
});

describe('T42 — una reserva no es una asistencia', () => {
  it('reservar no cuenta como acudir', async () => {
    await reg('booking', 'appt_1');
    await reg('booking', 'appt_2');

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.bookings).toBe(2);
    expect(m.attendances).toBe(0);
    expect(m.attendanceRate).toBe(0);
  });

  it('una ausencia deja la reserva sin asistencia', async () => {
    // Fixture de ausencia: se reservaron dos, acudió una.
    await reg('booking', 'appt_1');
    await reg('booking', 'appt_2');
    await reg('attendance', 'appt_1');

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.attendanceRate).toBe(0.5);
  });

  it('sin reservas no se inventa una tasa', async () => {
    // Dividir entre cero daría NaN, y un panel con «NaN%» hace dudar de todo lo demás.
    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.attendanceRate).toBeNull();
    expect(m.bookingRate).toBeNull();
  });

  it('una cancelación no produce asistencia', async () => {
    // Fixture de cancelación: la reserva existió, la asistencia nunca se registró.
    await reg('request', 'conv_1');
    await reg('booking', 'appt_1');

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.bookings).toBe(1);
    expect(m.attendances).toBe(0);
    expect(m.bookingRate).toBe(1);
    expect(m.attendanceRate).toBe(0);
  });

  it('con más reservas que solicitudes no enseña una tasa imposible', async () => {
    // Las reservas por WhatsApp o por la web no abren una solicitud: salía «10250 %».
    const { computeOutcomeMetrics } = await import('@/lib/outcomes/metrics');
    const counts: Record<string, number> = { request: 2, booking: 205, attendance: 168 };
    const fake = { outcomeEvent: {
      groupBy: async () => Object.entries(counts).map(([kind, n]) => ({ kind, _count: { _all: n } })),
      findMany: async () => [], aggregate: async () => ({ _sum: { costMinor: null } }), count: async () => 0,
    } };
    const m = await computeOutcomeMetrics(fake as never, { shopId: 'x' }, { from: new Date(0), to: new Date() });
    expect(m.bookings).toBe(205);
    expect(m.bookingRate).toBeNull();
  });
});

describe('T42 — un presupuesto no es un ingreso', () => {
  it('un importe fuera de un cobro se rechaza', async () => {
    const r = await reg('booking', 'appt_1', { amountMinor: 50_000, currency: 'DOP' });

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('AMOUNT_ON_NON_PAYMENT');
  });

  it('un cobro sin importe no se puede sumar', async () => {
    const r = await reg('payment', 'appt_1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('PAYMENT_WITHOUT_AMOUNT');
  });

  it('un importe sin moneda se rechaza', async () => {
    const r = await reg('payment', 'appt_1', { amountMinor: 50_000 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('AMOUNT_WITHOUT_CURRENCY');
  });

  it('solo se suma lo cobrado', async () => {
    await reg('payment', 'appt_1', { amountMinor: 50_000, currency: 'DOP' });
    await reg('payment', 'appt_2', { amountMinor: 30_000, currency: 'DOP' });

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.paymentsCollectedMinor).toBe(80_000);
    expect(m.currency).toBe('DOP');
  });

  it('dos monedas no se suman', async () => {
    // Sumar pesos y euros da un número sin significado.
    await reg('payment', 'appt_1', { amountMinor: 50_000, currency: 'DOP' });
    await reg('payment', 'appt_2', { amountMinor: 30_000, currency: 'EUR' });

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.currency).toBeNull();
    expect(m.paymentsCollectedMinor).toBe(0);
  });
});

describe('T42 — reembolso', () => {
  it('un cobro reembolsado deja de sumar', async () => {
    const c = await reg('payment', 'appt_1', { amountMinor: 50_000, currency: 'DOP' });
    await reg('payment', 'appt_2', { amountMinor: 30_000, currency: 'DOP' });
    if (!c.ok) return;

    await correctOutcome(
      prisma, { shopId: shopA, actorId: 'user_1' }, c.id, 'Reembolso solicitado',
    );

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.paymentsCollectedMinor).toBe(30_000);
  });

  it('el evento reembolsado no se borra', async () => {
    const c = await reg('payment', 'appt_1', { amountMinor: 50_000, currency: 'DOP' });
    if (!c.ok) return;

    await correctOutcome(
      prisma, { shopId: shopA, actorId: 'user_1' }, c.id, 'Reembolso solicitado',
    );

    // Borrarlo haría cuadrar el informe y perdería que hubo devolución.
    const e = await prisma.outcomeEvent.findUniqueOrThrow({ where: { id: c.id } });
    expect(e.amountMinor).toBe(50_000);
    expect(e.correctionReason).toBe('Reembolso solicitado');
    expect(e.correctedBy).toBe('user_1');
  });

  it('una corrección exige motivo', async () => {
    const c = await reg('payment', 'appt_1', { amountMinor: 50_000, currency: 'DOP' });
    if (!c.ok) return;

    await expect(
      correctOutcome(prisma, { shopId: shopA, actorId: 'u' }, c.id, '   '),
    ).rejects.toThrow(/motivo/i);
  });

  it('la base impide anular sin motivo', async () => {
    const c = await reg('payment', 'appt_1', { amountMinor: 50_000, currency: 'DOP' });
    if (!c.ok) return;

    await expect(
      prisma.outcomeEvent.update({ where: { id: c.id }, data: { correctedAt: DIA } }),
    ).rejects.toThrow();
  });

  it('anular dos veces conserva el motivo original', async () => {
    const c = await reg('payment', 'appt_1', { amountMinor: 50_000, currency: 'DOP' });
    if (!c.ok) return;

    await correctOutcome(prisma, { shopId: shopA, actorId: 'u1' }, c.id, 'Primero');
    await correctOutcome(prisma, { shopId: shopA, actorId: 'u2' }, c.id, 'Segundo');

    const e = await prisma.outcomeEvent.findUniqueOrThrow({ where: { id: c.id } });
    expect(e.correctionReason).toBe('Primero');
    expect(e.correctedBy).toBe('u1');
  });

  it('un reembolso no se registra como importe negativo', async () => {
    const r = await reg('payment', 'appt_1', { amountMinor: -50_000, currency: 'DOP' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NEGATIVE_AMOUNT');
  });

  it('una asistencia corregida sale de la tasa', async () => {
    await reg('booking', 'appt_1');
    await reg('booking', 'appt_2');
    const a = await reg('attendance', 'appt_1');
    await reg('attendance', 'appt_2');
    if (!a.ok) return;

    await correctOutcome(
      prisma, { shopId: shopA, actorId: 'u' }, a.id, 'Marcada por error: no acudió',
    );

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.attendanceRate).toBe(0.5);
  });
});

describe('T42 — coste desconocido no es coste cero', () => {
  it('un evento sin coste marca el total como incompleto', async () => {
    await reg('attendance', 'appt_1');

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.costComplete).toBe(false);
    expect(m.eventsMissingCost).toBe(1);
  });

  it('con coste incompleto no se publica coste por atención', async () => {
    // Parecería preciso siendo un suelo.
    await reg('attendance', 'appt_1', { costMinor: 500 });
    await reg('attendance', 'appt_2');

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.costPerResolvedMinor).toBeNull();
  });

  it('con todos los costes conocidos sí se publica', async () => {
    await reg('attendance', 'appt_1', { costMinor: 500 });
    await reg('attendance', 'appt_2', { costMinor: 300 });

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.costComplete).toBe(true);
    expect(m.costMinor).toBe(800);
    expect(m.costPerResolvedMinor).toBe(400);
  });

  it('el coste se puede imputar después', async () => {
    // Los mensajes oficiales se facturan por conversación y el importe llega con retraso.
    const a = await reg('attendance', 'appt_1');
    if (!a.ok) return;

    expect((await computeOutcomeMetrics(prisma, ctxA(), ventana())).costComplete).toBe(false);

    await attachCost(prisma, ctxA(), a.id, 750);

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.costComplete).toBe(true);
    expect(m.costMinor).toBe(750);
  });

  it('un coste negativo se rechaza', async () => {
    const a = await reg('attendance', 'appt_1');
    if (!a.ok) return;

    const r = await attachCost(prisma, ctxA(), a.id, -100);
    expect(r.ok).toBe(false);
  });

  it('un coste cero explícito sí es conocido', async () => {
    // Cero declarado y cero por desconocimiento son cosas distintas.
    await reg('attendance', 'appt_1', { costMinor: 0 });

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.costComplete).toBe(true);
    expect(m.costPerResolvedMinor).toBe(0);
  });
});

describe('T42 — descriptivo, no causal', () => {
  it('el resultado se declara descriptivo', async () => {
    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.interpretation).toBe('descriptive');
  });

  it('el agregado exportable lo mantiene', async () => {
    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(toExportableAggregate(m).interpretation).toBe('descriptive');
  });

  it('el export no lleva datos de pacientes', async () => {
    await reg('payment', 'appt_1', { amountMinor: 50_000, currency: 'DOP' });

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    const claves = Object.keys(toExportableAggregate(m));

    // Solo recuentos e importes: ni nombres, ni teléfonos, ni servicios. Un servicio de
    // una clínica de salud es un dato sensible por sí mismo.
    for (const prohibida of ['name', 'phone', 'client', 'service', 'patient', 'sourceId']) {
      expect(claves.some((k) => k.toLowerCase().includes(prohibida))).toBe(false);
    }
  });
});

describe('T42 — el coste se declara como estimación', () => {
  it('las métricas dicen que el coste es estimado', async () => {
    // Meta factura por conversación de 24 h y la factura llega después, así que estas
    // cifras salen de tarifas declaradas. Una cifra de coste sin advertencia se lee
    // como factura.
    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.cost.basis).toBe('estimated');
    expect(m.cost.note).toMatch(/no conciliado|estimado/i);
  });

  it('el export lleva la misma advertencia', async () => {
    // Un agregado que sale de la aplicación acaba en una hoja de cálculo donde nadie
    // recuerda de dónde salió el número.
    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(toExportableAggregate(m).costBasis).toBe('estimated');
  });
});

describe('T42 — la ventana usa la fecha del hecho', () => {
  it('un cobro de la semana pasada registrado hoy no cambia de semana', async () => {
    const agosto = new Date('2026-08-20T10:00:00Z');
    await reg('payment', 'appt_viejo', {
      occurredAt: agosto, amountMinor: 99_000, currency: 'DOP',
    });
    await reg('payment', 'appt_1', { amountMinor: 50_000, currency: 'DOP' });

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.paymentsCollectedMinor).toBe(50_000);
  });

  it('el extremo superior es exclusivo', async () => {
    // Con ambos extremos incluidos, un evento en el borde cuenta en dos periodos.
    await reg('booking', 'appt_borde', { occurredAt: HASTA });

    const m = await computeOutcomeMetrics(prisma, ctxA(), ventana());
    expect(m.bookings).toBe(0);
  });
});

describe('T42 — aislamiento entre clínicas', () => {
  it('los eventos de A no cuentan en B', async () => {
    await reg('booking', 'appt_1');
    await reg('attendance', 'appt_1');

    const m = await computeOutcomeMetrics(prisma, { shopId: shopB }, ventana());
    expect(m.bookings).toBe(0);
    expect(m.attendances).toBe(0);
  });

  it('el mismo origen en dos clínicas son dos eventos', async () => {
    await reg('booking', 'appt_1');
    await recordOutcome(prisma, { shopId: shopB }, {
      kind: 'booking', sourceType: 'appointment', sourceId: 'appt_1', occurredAt: DIA,
    });

    expect(await prisma.outcomeEvent.count()).toBe(2);
  });

  it('no se puede corregir un evento de otra clínica', async () => {
    const c = await reg('payment', 'appt_1', { amountMinor: 50_000, currency: 'DOP' });
    if (!c.ok) return;

    const r = await correctOutcome(
      prisma, { shopId: shopB, actorId: 'u' }, c.id, 'Reembolso',
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('NOT_FOUND');
  });

  it('no se puede imputar coste a un evento de otra clínica', async () => {
    const a = await reg('attendance', 'appt_1');
    if (!a.ok) return;

    const r = await attachCost(prisma, { shopId: shopB }, a.id, 500);
    expect(r.ok).toBe(false);
  });
});
