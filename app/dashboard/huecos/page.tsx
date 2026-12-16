/**
 * Llenado de huecos.
 *
 * Cuando alguien cancela o cambia su cita, IAEVA ofrece ese horario por WhatsApp a la
 * lista de espera y a los pacientes que pidieron adelantar la suya. El primero que dice
 * «sí» se lo queda; si era un adelanto, su horario antiguo se ofrece a la siguiente
 * persona. Aquí la clínica ve lo recuperado, lo que está en curso y ajusta las reglas.
 */

'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Repeat } from 'lucide-react';
import { formatMinorUnits } from '@/lib/localization/money';
import { uses24hClock } from '@/lib/localization/datetime';

interface Data {
  settings: { enabled: boolean; offerTtlMinutes: number; minNoticeMinutes: number; minGainMinutes: number };
  clock: { timeZone: string; country: string | null; currency: string };
  stats: {
    released: number; filledByIaeva: number; advanced: number; fromWaitlist: number; filledOther: number;
    waitlistRevenueMinor: number; advanceQueue: number; waitlist: number;
  };
  open: Array<{
    id: string; startTime: string; endTime: string; professional: string | null; service: string | null;
    offersSent: number; reason: string; chainDepth: number;
    liveOffer: { kind: string; expiresAt: string } | null;
  }>;
  recent: Array<{
    id: string; startTime: string; professional: string | null; service: string | null; status: string;
    filledVia: string | null; offersSent: number; reason: string; chainDepth: number; closedAt: string | null;
  }>;
}

const TTL_OPTIONS = [10, 15, 20, 30, 45, 60];
const NOTICE_OPTIONS = [
  { label: '30 minutos', value: 30 },
  { label: '1 hora', value: 60 },
  { label: '2 horas', value: 120 },
  { label: '3 horas', value: 180 },
  { label: '6 horas', value: 360 },
  { label: '12 horas', value: 720 },
  { label: '1 día', value: 1440 },
];
const GAIN_OPTIONS = [
  { label: '3 horas', value: 180 },
  { label: '6 horas', value: 360 },
  { label: '12 horas', value: 720 },
  { label: '1 día', value: 1440 },
  { label: '2 días', value: 2880 },
  { label: '1 semana', value: 10080 },
];

function fmt(iso: string, clock: Data['clock']) {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat('es', { timeZone: clock.timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(d);
  const time = new Intl.DateTimeFormat('es', {
    timeZone: clock.timeZone, hour: 'numeric', minute: '2-digit', hour12: !uses24hClock(clock.country ?? 'DO'),
  }).format(d);
  return { day, time };
}

function minutesLeft(iso: string) {
  return Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
}

const OUTCOME: Record<string, { text: string; tone: string }> = {
  'filled:advance': { text: 'Adelantó su cita un paciente', tone: 'text-emerald-700 bg-emerald-50' },
  'filled:waitlist': { text: 'Reservado desde la lista de espera', tone: 'text-emerald-700 bg-emerald-50' },
  'filled:other': { text: 'Ocupado por otra vía', tone: 'text-sky-700 bg-sky-50' },
  exhausted: { text: 'Nadie lo aceptó', tone: 'text-gray-600 bg-gray-100' },
  expired: { text: 'Llegó la hora sin ocuparse', tone: 'text-gray-600 bg-gray-100' },
  cancelled: { text: 'Cancelado', tone: 'text-gray-600 bg-gray-100' },
};

const REASON: Record<string, string> = {
  cancellation: 'Cancelación',
  reschedule: 'Cambio de hora',
  advance: 'Liberado por un adelanto',
  deletion: 'Cita eliminada',
};

export default function HuecosPage() {
  const [d, setD] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/shop/gap-fill');
      if (r.ok) setD(await r.json());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // Las ofertas caducan en minutos: refrescar cada minuto mantiene la cuenta atrás al día.
    const t = setInterval(() => { void load(); }, 60_000);
    return () => clearInterval(t);
  }, [load]);

  async function save(patch: Record<string, unknown>) {
    setSaving(true);
    setError(null);
    try {
      const r = await fetch('/api/shop/gap-fill', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(r.status === 403 ? 'Solo un administrador puede cambiar estos ajustes.' : data.error ?? 'No se pudo guardar.');
        return;
      }
      setD(data);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="p-6">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />Cargando…
        </p>
      </div>
    );
  }
  if (!d) return <div className="p-6 text-sm text-muted-foreground">No se pudo cargar el llenado de huecos.</div>;

  const { settings: s, stats, clock } = d;
  const selectCls = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white disabled:opacity-60';

  return (
    <div className="p-6 max-w-5xl">
      <header className="flex items-center gap-2 mb-1">
        <Repeat className="w-5 h-5 text-primary" aria-hidden="true" />
        <h1 className="text-xl font-bold text-charcoal">Llenado de huecos</h1>
      </header>
      <p className="text-sm text-muted-foreground mb-6 max-w-2xl">
        Cuando alguien cancela o cambia su cita, IAEVA ofrece ese horario por WhatsApp a tu lista
        de espera y a los pacientes que pidieron adelantar la suya. El primero que responde «sí»
        se lo queda. Si era un adelanto, su horario anterior se ofrece a la siguiente persona.
      </p>

      {/* ── Estado ─────────────────────────────────────────────────────── */}
      <section className="bg-white border border-gray-200 rounded-2xl p-5 mb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-charcoal">
              {s.enabled ? 'Activo: los horarios liberados se ofrecen solos' : 'Apagado: los horarios liberados se quedan libres'}
            </h2>
            <p className="text-sm text-muted-foreground mt-0.5 max-w-xl">
              {s.enabled
                ? `Ahora mismo hay ${stats.advanceQueue} ${stats.advanceQueue === 1 ? 'cita' : 'citas'} con aviso de adelanto y ${stats.waitlist} ${stats.waitlist === 1 ? 'persona' : 'personas'} en la lista de espera.`
                : 'Al apagarlo se retiran las ofertas en curso y no se envía ninguna nueva.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={s.enabled}
            disabled={saving}
            onClick={() => save({ enabled: !s.enabled })}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${s.enabled ? 'bg-primary' : 'bg-gray-300'}`}
          >
            <span className="sr-only">{s.enabled ? 'Apagar el llenado de huecos' : 'Activar el llenado de huecos'}</span>
            <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${s.enabled ? 'translate-x-6' : 'translate-x-1'}`} />
          </button>
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      </section>

      {/* ── Últimos 30 días ────────────────────────────────────────────── */}
      <section className="mb-5" aria-labelledby="h-stats">
        <h2 id="h-stats" className="text-sm font-semibold text-charcoal mb-2">Últimos 30 días</h2>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-px bg-gray-200 border border-gray-200 rounded-2xl overflow-hidden">
          <div className="bg-white p-4">
            <dt className="text-xs text-muted-foreground">Horarios liberados</dt>
            <dd className="text-2xl font-bold text-charcoal mt-1 tabular-nums">{stats.released}</dd>
          </div>
          <div className="bg-white p-4">
            <dt className="text-xs text-muted-foreground">Reocupados por IAEVA</dt>
            <dd className="text-2xl font-bold text-charcoal mt-1 tabular-nums">{stats.filledByIaeva}</dd>
            {stats.filledOther > 0 && <p className="text-xs text-muted-foreground mt-1">y {stats.filledOther} por otra vía</p>}
          </div>
          <div className="bg-white p-4">
            <dt className="text-xs text-muted-foreground">Citas adelantadas</dt>
            <dd className="text-2xl font-bold text-charcoal mt-1 tabular-nums">{stats.advanced}</dd>
          </div>
          <div className="bg-white p-4">
            <dt className="text-xs text-muted-foreground">Ingresos desde la lista de espera</dt>
            <dd className="text-2xl font-bold text-charcoal mt-1 tabular-nums">{formatMinorUnits(stats.waitlistRevenueMinor, clock.currency)}</dd>
            <p className="text-xs text-muted-foreground mt-1">{stats.fromWaitlist} {stats.fromWaitlist === 1 ? 'reserva nueva' : 'reservas nuevas'}</p>
          </div>
        </dl>
      </section>

      {/* ── En curso ───────────────────────────────────────────────────── */}
      <section className="bg-white border border-gray-200 rounded-2xl p-5 mb-5" aria-labelledby="h-open">
        <h2 id="h-open" className="text-base font-semibold text-charcoal">Horarios libres ahora</h2>
        {d.open.length === 0 ? (
          <p className="text-sm text-muted-foreground mt-1">
            No hay ninguno. Cuando alguien cancele, lo verás aquí mientras IAEVA busca quién lo ocupe.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-gray-100">
            {d.open.map((r) => {
              const at = fmt(r.startTime, clock);
              return (
                <li key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-charcoal">
                      <span className="capitalize">{at.day}</span>, {at.time}
                      {r.professional && <span className="text-muted-foreground font-normal"> con {r.professional}</span>}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {REASON[r.reason] ?? r.reason}{r.service ? ` de ${r.service}` : ''}
                      {r.offersSent > 0 && ` · ${r.offersSent} ${r.offersSent === 1 ? 'oferta enviada' : 'ofertas enviadas'}`}
                    </p>
                  </div>
                  <span className="text-xs font-medium rounded-full px-2.5 py-1 text-amber-800 bg-amber-50">
                    {r.liveOffer
                      ? `${r.liveOffer.kind === 'advance' ? 'Ofrecido para adelantar' : 'Ofrecido a lista de espera'}, quedan ${minutesLeft(r.liveOffer.expiresAt)} min`
                      : 'Esperando al siguiente envío'}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* ── Actividad ──────────────────────────────────────────────────── */}
      {d.recent.length > 0 && (
        <section className="bg-white border border-gray-200 rounded-2xl p-5 mb-5" aria-labelledby="h-recent">
          <h2 id="h-recent" className="text-base font-semibold text-charcoal">Actividad reciente</h2>
          <ul className="mt-3 divide-y divide-gray-100">
            {d.recent.map((r) => {
              const at = fmt(r.startTime, clock);
              const o = OUTCOME[r.status === 'filled' ? `filled:${r.filledVia}` : r.status] ?? { text: r.status, tone: 'text-gray-600 bg-gray-100' };
              return (
                <li key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-charcoal">
                      <span className="capitalize">{at.day}</span>, {at.time}
                      {r.professional && <span className="text-muted-foreground"> con {r.professional}</span>}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {REASON[r.reason] ?? r.reason}
                      {r.offersSent > 0 && ` · ${r.offersSent} ${r.offersSent === 1 ? 'oferta' : 'ofertas'}`}
                    </p>
                  </div>
                  <span className={`text-xs font-medium rounded-full px-2.5 py-1 ${o.tone}`}>{o.text}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ── Ajustes ────────────────────────────────────────────────────── */}
      <section className="bg-white border border-gray-200 rounded-2xl p-5" aria-labelledby="h-settings">
        <h2 id="h-settings" className="text-base font-semibold text-charcoal mb-4">Reglas</h2>
        <div className="grid gap-5 md:grid-cols-3">
          <div>
            <label htmlFor="ttl" className="block text-sm font-medium text-charcoal mb-1.5">Tiempo para responder</label>
            <select id="ttl" className={selectCls} value={s.offerTtlMinutes} disabled={saving} onChange={(e) => save({ offerTtlMinutes: Number(e.target.value) })}>
              {TTL_OPTIONS.includes(s.offerTtlMinutes) ? null : <option value={s.offerTtlMinutes}>{s.offerTtlMinutes} minutos</option>}
              {TTL_OPTIONS.map((v) => <option key={v} value={v}>{v} minutos</option>)}
            </select>
            <p className="text-xs text-muted-foreground mt-1.5">Si no contesta, se ofrece a la siguiente persona. Se acorta solo cuando el horario está cerca.</p>
          </div>
          <div>
            <label htmlFor="notice" className="block text-sm font-medium text-charcoal mb-1.5">Dejar de ofrecer antes de</label>
            <select id="notice" className={selectCls} value={s.minNoticeMinutes} disabled={saving} onChange={(e) => save({ minNoticeMinutes: Number(e.target.value) })}>
              {NOTICE_OPTIONS.some((o) => o.value === s.minNoticeMinutes) ? null : <option value={s.minNoticeMinutes}>{s.minNoticeMinutes} minutos</option>}
              {NOTICE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <p className="text-xs text-muted-foreground mt-1.5">Nadie recibe una oferta para dentro de muy poco: no le daría tiempo a llegar.</p>
          </div>
          <div>
            <label htmlFor="gain" className="block text-sm font-medium text-charcoal mb-1.5">Adelanto mínimo</label>
            <select id="gain" className={selectCls} value={s.minGainMinutes} disabled={saving} onChange={(e) => save({ minGainMinutes: Number(e.target.value) })}>
              {GAIN_OPTIONS.some((o) => o.value === s.minGainMinutes) ? null : <option value={s.minGainMinutes}>{s.minGainMinutes} minutos</option>}
              {GAIN_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <p className="text-xs text-muted-foreground mt-1.5">Solo se propone adelantar a quien gana al menos este tiempo. Así no se molesta por una hora.</p>
          </div>
        </div>
        <p className="text-xs text-muted-foreground mt-5 max-w-3xl">
          Primero se ofrece a la lista de espera y después a quien pidió adelantar, empezando por la
          cita más lejana. Solo se escribe a pacientes que dieron su permiso, nunca en tus horas de
          silencio, y cada paciente recibe una oferta a la vez.
        </p>
      </section>
    </div>
  );
}
