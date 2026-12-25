import Link from 'next/link';
import { db } from '@/lib/database';
import { loadSaasMetrics, INACTIVITY_DAYS, TRIAL_ENDING_DAYS, type ShopRef } from '@/lib/admin/saas-metrics';
import { requireOwnerPage } from '@/lib/admin-page';

export const dynamic = 'force-dynamic';

const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

const STATUS_LABEL: Record<string, string> = {
  active: 'Activa',
  pending_payment: 'Sin tarjeta',
  trialing: 'En prueba',
  past_due: 'Impagada',
  unpaid: 'Impagada',
  canceled: 'Cancelada',
  incomplete: 'Incompleta',
  incomplete_expired: 'Caducada',
  paused: 'Pausada',
  suspended: 'Suspendida',
};

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="bg-white border border-gray-200 rounded-2xl p-5">
      <h2 className="text-sm font-black text-charcoal">{title}</h2>
      {subtitle && <p className="text-xs text-gray-400 mt-0.5">{subtitle}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: 'success' | 'warning' | 'danger' }) {
  const t = tone === 'success' ? 'border-emerald-200 bg-emerald-50/40'
    : tone === 'warning' ? 'border-amber-200 bg-amber-50/40'
    : tone === 'danger' ? 'border-red-200 bg-red-50/40' : 'border-gray-200';
  return (
    <div className={`p-4 bg-white border ${t} rounded-2xl`}>
      <p className="text-xs font-semibold text-gray-500">{label}</p>
      <p className="text-2xl font-black text-charcoal mt-1">{value}</p>
      {hint && <p className="text-[11px] text-gray-400 mt-1">{hint}</p>}
    </div>
  );
}

function ShopLink({ s }: { s: ShopRef }) {
  return (
    <Link href={`/admin/shops/${s.id}`} className="font-semibold text-charcoal hover:text-fuchsia-700">
      {s.name}
    </Link>
  );
}

const th = 'text-left text-[11px] font-semibold text-gray-500 py-2 pr-4';
const td = 'py-2 pr-4 text-sm text-gray-700';

export default async function MetricasPage() {
  await requireOwnerPage();
  const m = await loadSaasMetrics(db);
  const r = m.revenue;
  const f = m.funnel;
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  const steps = [
    { label: 'Registrados', n: f.registered },
    { label: 'WhatsApp conectado', n: f.whatsapp },
    { label: 'Primera cita', n: f.firstAppointment },
    { label: 'Pagando', n: f.paying },
  ];

  return (
    <div className="space-y-6 max-w-7xl">
      <div>
        <h1 className="text-2xl font-black text-charcoal">Métricas SaaS</h1>
        <p className="text-sm text-gray-500 mt-1">
          Ingresos reales, activación, países, coste por negocio y riesgo de baja.
        </p>
      </div>

      {/* 1. Ingresos */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="MRR (suscripciones activas)" value={usd(r.mrr)} hint={`ARR ${usd(r.arr)} · ${r.active} negocios pagando`} tone="success" />
        <Stat label="En prueba" value={r.trialing} hint={`${usd(r.trialMrrPotential)} al mes si todas convierten`} />
        <Stat label="Impagadas" value={r.pastDue} hint={`${usd(r.pastDueMrr)} de MRR en riesgo`} tone={r.pastDue ? 'danger' : undefined} />
        <Stat label="Canceladas / sin suscripción" value={`${r.canceled} / ${r.noSubscription}`} hint={`${r.total} negocios en total`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card title="MRR por plan" subtitle="Precio de catálogo menos el descuento de fundador. Una suscripción anual se cuenta a precio mensual.">
          <table className="w-full">
            <thead><tr><th className={th}>Plan</th><th className={th}>Pagando</th><th className={th}>MRR</th></tr></thead>
            <tbody>
              {r.byPlan.map((p) => (
                <tr key={p.plan} className="border-t border-gray-100">
                  <td className={td}>{p.name} <span className="text-gray-400 text-xs">({p.plan})</span></td>
                  <td className={td}>{p.active}</td>
                  <td className={td}>{usd(p.mrr)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        {/* 2. Embudo */}
        <Card title="Embudo de activación" subtitle={`Negocios registrados en los últimos ${f.days} días. Cada paso incluye solo a quien superó el anterior.`}>
          <div className="space-y-2.5">
            {steps.map((s, i) => (
              <div key={s.label} className="flex items-center gap-3">
                <span className="w-40 text-xs font-semibold text-gray-600">{s.label}</span>
                <div className="flex-1 h-6 bg-gray-100 rounded-lg overflow-hidden">
                  <div className="h-full bg-fuchsia-500" style={{ width: f.registered ? `${(s.n / f.registered) * 100}%` : '0%' }} />
                </div>
                <span className="w-10 text-right text-xs font-bold text-gray-700">{s.n}</span>
                <span className="w-24 text-right text-[11px] text-gray-400">
                  {i === 0 ? '' : `${pct(s.n, steps[i - 1].n)} del paso anterior`}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* 3. Países */}
      <Card title="Por país" subtitle="Conversión = negocios que pagan sobre el total del país.">
        {m.byCountry.length === 0 ? (
          <p className="text-sm text-gray-400">Sin negocios todavía.</p>
        ) : (
          <table className="w-full">
            <thead><tr><th className={th}>País</th><th className={th}>Negocios</th><th className={th}>En prueba</th><th className={th}>Pagando</th><th className={th}>Conversión</th><th className={th}>MRR</th></tr></thead>
            <tbody>
              {m.byCountry.map((c) => (
                <tr key={c.country} className="border-t border-gray-100">
                  <td className={`${td} font-semibold`}>{c.country}</td>
                  <td className={td}>{c.shops}</td>
                  <td className={td}>{c.trialing}</td>
                  <td className={td}>{c.paying}</td>
                  <td className={td}>{c.conversionPct}%</td>
                  <td className={td}>{usd(c.mrr)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {/* 4. Coste por negocio */}
      <Card
        title="Coste frente a ingreso (últimos 30 días)"
        subtitle={`Coste estimado de mensajes oficiales y turnos de IA, no factura de Meta ni de OpenAI. Total estimado: ${usd(m.costs.totalCost)}. Ordenado de peor a mejor margen.`}
      >
        {m.costs.rows.length === 0 ? (
          <p className="text-sm text-gray-400">Sin actividad con coste en los últimos 30 días.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr><th className={th}>Negocio</th><th className={th}>País</th><th className={th}>Suscripción</th><th className={th}>Mensajes enviados</th><th className={th}>Ingreso</th><th className={th}>Coste</th><th className={th}>Margen</th></tr></thead>
              <tbody>
                {m.costs.rows.slice(0, 25).map((c) => (
                  <tr key={c.id} className="border-t border-gray-100">
                    <td className={td}><ShopLink s={c} /></td>
                    <td className={td}>{c.country}</td>
                    <td className={td}>{c.status ? STATUS_LABEL[c.status] ?? c.status : 'Sin suscripción'}</td>
                    <td className={td}>{c.outbound}</td>
                    <td className={td}>{usd(c.revenue)}</td>
                    <td className={td}>{usd(c.cost)}{c.incomplete && <span title="Hay eventos sin coste conocido: la cifra es un mínimo." className="ml-1 text-amber-600">*</span>}</td>
                    <td className={`${td} font-bold ${c.margin < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{usd(c.margin)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {m.costs.anyIncomplete && (
              <p className="text-[11px] text-amber-700 mt-2">* Hay eventos sin coste conocido: en esas filas el coste es un mínimo.</p>
            )}
          </div>
        )}
      </Card>

      {/* 5. Riesgo */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card title="Impagos" subtitle="Suscripciones impagadas y fin del periodo de gracia.">
          {m.risk.pastDue.length === 0 ? <p className="text-sm text-gray-400">Ninguno.</p> : (
            <ul className="space-y-2">
              {m.risk.pastDue.map((s) => (
                <li key={s.id} className="text-sm">
                  <ShopLink s={s} /> <span className="text-gray-400">· {s.country} · {usd(s.mrr)}/mes</span>
                  <p className="text-[11px] text-red-600">{s.gracePeriodEndsAt ? `Se suspende el ${fecha(s.gracePeriodEndsAt)}` : 'Sin fecha de gracia'}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Sin actividad" subtitle={`Pagando o en prueba, sin citas ni mensajes entrantes en ${INACTIVITY_DAYS} días o más.`}>
          {m.risk.inactive.length === 0 ? <p className="text-sm text-gray-400">Ninguno.</p> : (
            <ul className="space-y-2">
              {m.risk.inactive.slice(0, 20).map((s) => (
                <li key={s.id} className="text-sm">
                  <ShopLink s={s} /> <span className="text-gray-400">· {s.country} · {s.status ? STATUS_LABEL[s.status] ?? s.status : ''}</span>
                  <p className="text-[11px] text-amber-700">{s.daysInactive === null ? 'Nunca ha tenido actividad' : `${s.daysInactive} días sin actividad`}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Pruebas que terminan" subtitle={`En los próximos ${TRIAL_ENDING_DAYS} días.`}>
          {m.risk.trialsEnding.length === 0 ? <p className="text-sm text-gray-400">Ninguna.</p> : (
            <ul className="space-y-2">
              {m.risk.trialsEnding.map((s) => (
                <li key={s.id} className="text-sm">
                  <ShopLink s={s} /> <span className="text-gray-400">· {s.country}</span>
                  <p className={`text-[11px] ${s.hasAppointments ? 'text-gray-500' : 'text-amber-700'}`}>
                    Termina el {fecha(s.trialEnd)} · {s.hasAppointments ? 'ya tiene citas' : 'todavía sin citas'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
