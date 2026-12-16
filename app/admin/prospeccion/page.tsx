import { loadProspectingDashboard } from '@/lib/prospecting/dashboard';

export const dynamic = 'force-dynamic';

const CLASS_LABEL: Record<string, string> = {
  interested: 'Interesada',
  question: 'Pregunta',
  not_now: 'Ahora no',
  unsubscribe: 'Baja',
  wrong_person: 'Otra persona',
  auto_reply: 'Respuesta automática',
};

const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1)} %` : '—');
const fecha = (d: Date) => d.toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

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

const th = 'text-left text-[11px] font-semibold text-gray-500 py-2 pr-4';
const td = 'py-2 pr-4 text-sm text-gray-700 tabular-nums';

export default async function ProspeccionPage() {
  const d = await loadProspectingDashboard();
  const totals = d.funnel.reduce(
    (a, r) => ({ sent: a.sent + r.sent, replied: a.replied + r.replied, trials: a.trials + r.trials, paying: a.paying + r.paying }),
    { sent: 0, replied: 0, trials: 0, paying: 0 },
  );
  const spendTone = d.spend.month >= d.spend.cap ? 'danger' : d.spend.month >= d.spend.cap * 0.8 ? 'warning' : undefined;

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h1 className="text-xl font-black text-charcoal">Prospección</h1>
        <p className="text-sm text-gray-500 mt-1">
          {d.enabled ? `Motor encendido · países: ${d.countries.join(', ') || 'ninguno'}` : 'Motor apagado (PROSPECTING_ENABLED no es «true»).'}
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Clínicas de pago atribuidas" value={totals.paying} tone={totals.paying > 0 ? 'success' : undefined} hint={`${totals.trials} en prueba o pagando`} />
        <Stat label="Enviados hoy" value={`${d.today.sent} / ${d.today.cap}`} hint={`${d.queued} clínicas esperando envío`} />
        <Stat
          label="Rebotes y quejas (24 h)"
          value={`${d.last24h.bounced} · ${d.last24h.complained}`}
          hint={d.last24h.pause ? `En pausa por ${d.last24h.reason === 'bounces' ? 'rebotes' : 'quejas'}` : `de ${d.last24h.sent} enviados`}
          tone={d.last24h.pause ? 'danger' : undefined}
        />
        <Stat label="Gasto del mes" value={`${d.spend.month.toFixed(2)} USD`} hint={`tope ${d.spend.cap} USD`} tone={spendTone} />
      </div>

      <section className="bg-white border border-gray-200 rounded-2xl p-5">
        <h2 className="text-sm font-black text-charcoal">Embudo por país, categoría y variante</h2>
        <p className="text-xs text-gray-400 mt-0.5">
          Respuesta {pct(totals.replied, totals.sent)} · prueba {pct(totals.trials, totals.sent)} · pago {pct(totals.paying, totals.sent)} de las clínicas contactadas
        </p>
        {d.funnel.length === 0 ? (
          <p className="text-sm text-gray-500 mt-4">Todavía no hay clínicas descubiertas. El descubrimiento corre cada día a las 06:15 UTC.</p>
        ) : (
          <div className="overflow-x-auto mt-4">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-100">
                  {['País · categoría · variante', 'Descubiertas', 'Elegibles', 'Contactadas', 'Respondieron', 'Prueba', 'WhatsApp', 'Pago'].map((h) => (
                    <th key={h} className={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.funnel.map((r) => (
                  <tr key={r.key} className="border-b border-gray-50">
                    <td className={`${td} font-semibold text-charcoal`}>{r.key}</td>
                    <td className={td}>{r.discovered}</td>
                    <td className={td}>{r.eligible}</td>
                    <td className={td}>{r.sent}</td>
                    <td className={td}>{r.replied}</td>
                    <td className={td}>{r.trials}</td>
                    <td className={td}>{r.whatsappConnected}</td>
                    <td className={`${td} font-bold`}>{r.paying}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white border border-gray-200 rounded-2xl p-5">
        <h2 className="text-sm font-black text-charcoal">Últimas respuestas</h2>
        {d.replies.length === 0 ? (
          <p className="text-sm text-gray-500 mt-4">Ninguna clínica ha respondido todavía.</p>
        ) : (
          <table className="w-full mt-4">
            <thead>
              <tr className="border-b border-gray-100">
                {['Cuándo', 'Clínica', 'Clase', 'Asunto'].map((h) => <th key={h} className={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {d.replies.map((r) => (
                <tr key={r.id} className="border-b border-gray-50">
                  <td className={td}>{fecha(r.at)}</td>
                  <td className={`${td} font-semibold text-charcoal`}>{r.clinic} <span className="text-gray-400 font-normal">({r.country})</span></td>
                  <td className={td}>{r.classification ? CLASS_LABEL[r.classification] ?? r.classification : '—'}</td>
                  <td className={`${td} truncate max-w-xs`}>{r.subject}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
