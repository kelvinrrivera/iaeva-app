/**
 * Resultados (T42).
 *
 * Los números que dicen si esto le sirve a la clínica.
 *
 * ## Descriptivo, no causal
 *
 * La pantalla lo dice en texto, no solo en el JSON. Que las citas suban el mes que se
 * activan los recordatorios no demuestra que fueran los recordatorios: pudo ser la
 * temporada o una recepcionista nueva. Si la clínica decide creyendo que lo demuestra, se
 * la hemos hecho decidir con un dato que no teníamos.
 *
 * ## El coste se presenta como estimación
 *
 * Meta factura por conversación de 24 h y la factura llega después. Una cifra de coste sin
 * esa advertencia se lee como factura, y alguien la compara con su banco.
 */

'use client';

import { useState, useEffect, useCallback } from 'react';
import { formatMinorUnits } from '@/lib/localization/money';
import { TrendingUp, Loader2, Info, Download } from 'lucide-react';

interface Metrics {
  interpretation: string;
  requests: number;
  interventions: number;
  bookings: number;
  attendances: number;
  attendanceRate: number | null;
  bookingRate: number | null;
  paymentsCollectedMinor: number;
  currency: string | null;
  costMinor: number;
  costComplete: boolean;
  eventsMissingCost: number;
  costPerResolvedMinor: number | null;
  cost: { basis: string; note: string };
}

/** Rangos habituales. Un selector de fechas libre casi nunca se usa. */
const RANGOS = [
  { label: 'Este mes', dias: 0 },
  { label: 'Últimos 30 días', dias: 30 },
  { label: 'Últimos 90 días', dias: 90 },
];

export default function OutcomesPage() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [rango, setRango] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const hasta = new Date();
      const desde = new Date();
      if (RANGOS[rango].dias === 0) {
        desde.setUTCDate(1);
        desde.setUTCHours(0, 0, 0, 0);
      } else {
        desde.setDate(desde.getDate() - RANGOS[rango].dias);
      }

      const r = await fetch(
        `/api/analytics/outcomes?from=${desde.toISOString()}&to=${hasta.toISOString()}`,
      );
      if (r.ok) setMetrics(await r.json());
    } finally {
      setLoading(false);
    }
  }, [rango]);

  useEffect(() => { load(); }, [load]);

  // Unidades menores con el exponente de cada moneda (el peso chileno no tiene fracción).
  const money = (minor: number, currency: string | null) => formatMinorUnits(minor, currency ?? 'DOP');

  const pct = (v: number | null) =>
    v === null ? '—' : `${Math.round(v * 100)}%`;

  return (
    <div className="p-6 max-w-5xl">
      <header className="flex items-center gap-2 mb-1">
        <TrendingUp className="w-5 h-5 text-primary" aria-hidden="true" />
        <h1 className="text-xl font-bold text-charcoal">Resultados</h1>
      </header>

      {/* La advertencia va arriba, no en una nota al pie que nadie lee. */}
      <p className="flex items-start gap-2 text-xs text-muted-foreground bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 mb-5 max-w-2xl">
        <Info className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
        <span>
          Estos números describen <strong>qué pasó</strong>, no qué lo causó. Una subida
          puede deberse a la temporada, a una campaña o al equipo, no necesariamente al
          asistente.
        </span>
      </p>

      <div className="flex gap-1 mb-6" role="tablist" aria-label="Periodo">
        {RANGOS.map((r, i) => (
          <button
            key={r.label}
            role="tab"
            aria-selected={rango === i}
            onClick={() => setRango(i)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
              rango === i ? 'bg-primary text-white' : 'text-gray-600 hover:bg-gray-100'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {loading && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          Cargando…
        </p>
      )}

      {!loading && metrics && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
            <Tarjeta label="Solicitudes" valor={String(metrics.requests)}
              nota="Gestiones que alguien pidió" />
            <Tarjeta label="Reservas" valor={String(metrics.bookings)}
              nota="Citas agendadas" />
            <Tarjeta label="Asistencias" valor={String(metrics.attendances)}
              nota="Citas a las que acudieron" />
            <Tarjeta label="Intervenciones" valor={String(metrics.interventions)}
              nota="Veces que el sistema actuó solo" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-6">
            <Tarjeta
              label="Asistencia"
              valor={pct(metrics.attendanceRate)}
              nota="Acudieron / reservaron. Incluye citas futuras aún sin ocurrir."
            />
            <Tarjeta
              label="Conversión"
              valor={pct(metrics.bookingRate)}
              nota="Reservaron / lo pidieron"
            />
            <Tarjeta
              label="Cobrado"
              valor={money(metrics.paymentsCollectedMinor, metrics.currency)}
              nota="Solo lo cobrado, no lo presupuestado"
            />
          </div>

          <section className="bg-white rounded-2xl border border-gray-200 p-4">
            <h2 className="font-semibold text-sm text-charcoal mb-3">Coste</h2>

            {metrics.costComplete ? (
              <div className="flex flex-wrap gap-8">
                <div>
                  <p className="text-xs text-muted-foreground">Coste del periodo</p>
                  <p className="text-lg font-bold text-charcoal">
                    {money(metrics.costMinor, 'USD')}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Por atención resuelta</p>
                  <p className="text-lg font-bold text-charcoal">
                    {metrics.costPerResolvedMinor !== null
                      ? money(metrics.costPerResolvedMinor, 'USD')
                      : '—'}
                  </p>
                </div>
              </div>
            ) : (
              /* Incompleto se dice. Un coste parcial presentado como total parece
                 preciso siendo un suelo, y esa cifra decide renovaciones. */
              <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                Faltan {metrics.eventsMissingCost} eventos por imputar, así que no se
                muestra el coste por atención: sería menor que el real.
              </p>
            )}

            <p className="text-xs text-muted-foreground mt-3">{metrics.cost.note}</p>
          </section>

          <a
            href={`/api/analytics/outcomes?format=export&from=${
              new Date(Date.now() - (RANGOS[rango].dias || 30) * 86400000).toISOString()
            }&to=${new Date().toISOString()}`}
            className="inline-flex items-center gap-1.5 text-xs font-medium mt-5 px-3 py-2 rounded-lg border border-gray-200 hover:bg-gray-50"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Exportar agregado
          </a>
          <p className="text-xs text-muted-foreground mt-1">
            Solo totales. No incluye nombres, teléfonos ni servicios de pacientes.
          </p>
        </>
      )}
    </div>
  );
}

function Tarjeta({ label, valor, nota }: { label: string; valor: string; nota: string }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-bold text-charcoal mt-0.5">{valor}</p>
      <p className="text-xs text-muted-foreground mt-1">{nota}</p>
    </div>
  );
}
