import Link from 'next/link';
import ControlPanel from '@/components/admin/prospecting/ControlPanel';
import { Card, CLASS_LABEL, DayBars, fecha, pct, Stat, STATUS_LABEL, SubNav, td, th } from '@/components/admin/prospecting/ui';
import { PROSPECTING_COUNTRY_OPTIONS } from '@/lib/prospecting/control';
import { loadProspectingDashboard } from '@/lib/prospecting/dashboard';
import { requireOwnerPage } from '@/lib/admin-page';

export const dynamic = 'force-dynamic';

const MODE_BANNER = {
  ON: { text: 'Motor encendido', cls: 'bg-emerald-50 border-emerald-200 text-emerald-900' },
  PAUSED: { text: 'Motor en pausa', cls: 'bg-amber-50 border-amber-200 text-amber-900' },
  OFF: { text: 'Motor apagado', cls: 'bg-gray-100 border-gray-200 text-gray-700' },
} as const;

const CRON_LABEL: Record<string, string> = {
  'prospect-discover': 'Descubrimiento (06:15 UTC)',
  'prospect-send': 'Envío (cada 10 min, 13–23 UTC, lun–vie)',
  'trial-activation': 'Activación de pruebas (cada hora)',
};

const STEP_LABEL: Record<string, string> = {
  welcome: 'Bienvenida', connect_whatsapp: 'Conectar WhatsApp', add_services: 'Añadir servicios',
  first_booking: 'Primera cita', renewal_notice: 'Aviso de renovación',
};

const STATUS_ORDER = ['QUEUED', 'IN_SEQUENCE', 'REPLIED', 'TRIAL', 'PAYING', 'DONE', 'SUPPRESSED', 'INELIGIBLE'];

export default async function ProspeccionPage() {
  await requireOwnerPage();
  const d = await loadProspectingDashboard();
  const c = d.control;
  const totals = d.funnel.reduce(
    (a, r) => ({ discovered: a.discovered + r.discovered, sent: a.sent + r.sent, replied: a.replied + r.replied, trials: a.trials + r.trials, whatsapp: a.whatsapp + r.whatsappConnected, paying: a.paying + r.paying }),
    { discovered: 0, sent: 0, replied: 0, trials: 0, whatsapp: 0, paying: 0 },
  );
  const spendTone = d.spend.month >= d.spend.cap ? 'danger' : d.spend.month >= d.spend.cap * 0.8 ? 'warning' : undefined;
  const bounceRate = d.health7d.sent ? d.health7d.bounced / d.health7d.sent : 0;
  const complaintRate = d.health7d.sent ? d.health7d.complained / d.health7d.sent : 0;
  const banner = MODE_BANNER[c.mode];

  const warnings: string[] = [];
  if (c.mode === 'ON' && c.countries.length === 0) warnings.push('No hay ningún país activo: no se enviará nada.');
  if (d.spend.month >= d.spend.cap) warnings.push(`Tope de gasto alcanzado (${d.spend.cap} USD): no se busca ni se envía hasta el día 1.`);
  if (c.mode === 'ON' && d.queued === 0) warnings.push('La cola está vacía: no hay clínicas esperando envío.');
  const failedCron = d.crons.find((r) => r.status === 'failed');
  if (failedCron) warnings.push(`La última ejecución fallida: ${CRON_LABEL[failedCron.name] ?? failedCron.name} (${fecha(failedCron.startedAt)}).`);

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h1 className="text-xl font-black text-charcoal">Prospección automática</h1>
        <p className="text-sm text-gray-500 mt-1">Busca clínicas, les escribe, contesta sus respuestas y sigue cada alta hasta el pago.</p>
      </div>
      <SubNav current="resumen" />

      <div role="status" className={`border rounded-2xl px-5 py-3 ${banner.cls}`}>
        <p className="text-sm font-black">{banner.text}{c.modeReason ? ` · ${c.modeReason}` : ''}</p>
        <p className="text-xs mt-0.5">Países: {c.countries.join(', ') || 'ninguno'} · tope diario {c.dailyCapMax} · tope mensual {c.monthlyBudgetUsd} USD · emails de activación {c.trialActivationEnabled ? 'activados' : 'desactivados'}</p>
      </div>

      {warnings.length > 0 && (
        <ul className="space-y-1">
          {warnings.map((w) => <li key={w} className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{w}</li>)}
        </ul>
      )}

      <ControlPanel
        mode={c.mode}
        modeReason={c.modeReason}
        updatedBy={c.updatedBy}
        updatedAt={c.updatedAt.toISOString()}
        settings={{ countries: c.countries, monthlyBudgetUsd: c.monthlyBudgetUsd, dailyCapMax: c.dailyCapMax, trialActivationEnabled: c.trialActivationEnabled }}
        countryOptions={PROSPECTING_COUNTRY_OPTIONS}
      />

      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <Stat label="Clínicas de pago" value={totals.paying} tone={totals.paying > 0 ? 'success' : undefined} hint="atribuidas al motor" />
        <Stat label="En prueba" value={totals.trials} hint={`${totals.whatsapp} con WhatsApp conectado`} />
        <Stat label="Respondieron" value={totals.replied} hint={`${pct(totals.replied, totals.sent)} de contactadas`} />
        <Stat label="Contactadas" value={totals.sent} hint={`de ${totals.discovered} descubiertas`} />
        <Stat label="Enviados hoy" value={`${d.today.sent} / ${d.today.cap}`} hint={`${d.queued} esperando envío`} />
        <Stat label="Gasto del mes" value={`${d.spend.month.toFixed(2)} $`} hint={`tope ${d.spend.cap} USD`} tone={spendTone} />
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <Card title="Actividad de los últimos 14 días">
          <div className="space-y-5">
            <DayBars title="Emails enviados por día" unit="enviados" points={d.days.map((p) => ({ day: p.day, value: p.sent }))} />
            <DayBars title="Respuestas recibidas por día" unit="respuestas" points={d.days.map((p) => ({ day: p.day, value: p.replies }))} />
          </div>
        </Card>
        <Card title="Salud del dominio de envío" subtitle="Pausa automática con rebotes > 3 % o quejas > 0,1 % en 24 h (mín. 50 envíos)">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-xs text-gray-500">Rebotes 24 h</dt><dd className="font-black text-charcoal tabular-nums">{d.last24h.bounced} / {d.last24h.sent}</dd></div>
            <div><dt className="text-xs text-gray-500">Quejas 24 h</dt><dd className="font-black text-charcoal tabular-nums">{d.last24h.complained}</dd></div>
            <div><dt className="text-xs text-gray-500">Rebotes 7 días</dt><dd className={`font-black tabular-nums ${bounceRate > 0.03 ? 'text-red-700' : 'text-charcoal'}`}>{pct(d.health7d.bounced, d.health7d.sent)}</dd></div>
            <div><dt className="text-xs text-gray-500">Quejas 7 días</dt><dd className={`font-black tabular-nums ${complaintRate > 0.001 ? 'text-red-700' : 'text-charcoal'}`}>{pct(d.health7d.complained, d.health7d.sent)}</dd></div>
            <div><dt className="text-xs text-gray-500">Bajas registradas</dt><dd className="font-black text-charcoal tabular-nums"><Link href="/admin/prospeccion/bajas" className="hover:text-fuchsia-700">{d.suppressions}</Link></dd></div>
            <div><dt className="text-xs text-gray-500">Estado</dt><dd className="font-black text-charcoal">{d.last24h.pause ? 'Umbral superado' : 'Normal'}</dd></div>
          </dl>
        </Card>
        <Card title="Gasto del mes por proveedor" subtitle={`Tope ${d.spend.cap} USD (DataForSEO + OpenAI)`}>
          {d.spendByProvider.length === 0 ? <p className="text-sm text-gray-500">Sin gasto este mes.</p> : (
            <ul className="space-y-2">
              {d.spendByProvider.map((s) => (
                <li key={s.provider} className="flex justify-between text-sm"><span className="text-gray-600">{s.provider === 'DATAFORSEO' ? 'DataForSEO (búsqueda)' : 'OpenAI (redacción y respuestas)'}</span><span className="font-bold tabular-nums">{s.usd.toFixed(2)} USD</span></li>
              ))}
            </ul>
          )}
          <div className="mt-4 h-2 bg-gray-100 rounded-full overflow-hidden" role="meter" aria-valuemin={0} aria-valuemax={d.spend.cap} aria-valuenow={d.spend.month} aria-label="Gasto del mes frente al tope">
            <div className={`h-full ${spendTone === 'danger' ? 'bg-red-600' : spendTone === 'warning' ? 'bg-amber-500' : 'bg-teal-600'}`} style={{ width: `${Math.min(100, (d.spend.month / Math.max(1, d.spend.cap)) * 100)}%` }} />
          </div>
        </Card>
      </div>

      <Card title="Clínicas por estado">
        <div className="flex flex-wrap gap-2">
          {STATUS_ORDER.map((s) => (
            <Link key={s} href={`/admin/prospeccion/clinicas?status=${s}`} className="px-3 py-2 rounded-xl border border-gray-200 hover:border-gray-400 text-sm">
              <span className="text-gray-500">{STATUS_LABEL[s]}</span> <span className="font-black text-charcoal tabular-nums ml-1">{d.statusCounts[s] ?? 0}</span>
            </Link>
          ))}
        </div>
      </Card>

      <Card title="Embudo por país, categoría y variante" subtitle={`Respuesta ${pct(totals.replied, totals.sent)} · prueba ${pct(totals.trials, totals.sent)} · pago ${pct(totals.paying, totals.sent)} de las clínicas contactadas`}>
        {d.funnel.length === 0 ? (
          <p className="text-sm text-gray-500">Todavía no hay clínicas descubiertas. Con el motor encendido o en pausa, el descubrimiento corre cada día a las 06:15 UTC, o pulsa «Buscar clínicas ahora».</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr className="border-b border-gray-100">{['País · categoría · variante', 'Descubiertas', 'Aptas', 'Contactadas', 'Respondieron', 'Prueba', 'WhatsApp', 'Pago'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>
                {d.funnel.map((r) => (
                  <tr key={r.key} className="border-b border-gray-50">
                    <td className={`${td} font-semibold text-charcoal`}>{r.key}</td>
                    <td className={td}>{r.discovered}</td><td className={td}>{r.eligible}</td><td className={td}>{r.sent}</td>
                    <td className={td}>{r.replied}</td><td className={td}>{r.trials}</td><td className={td}>{r.whatsappConnected}</td>
                    <td className={`${td} font-bold`}>{r.paying}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Variantes del email" subtitle="Se elige sola la que más pruebas y pagos consigue (con un 10 % de exploración)">
          <table className="w-full">
            <thead><tr className="border-b border-gray-100">{['Variante', 'Envíos', 'Pruebas', 'Pagos', 'Prueba / envío'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {d.variants.map((v) => (
                <tr key={v.key} className="border-b border-gray-50">
                  <td className={`${td} font-semibold text-charcoal`}>{v.key}{!v.active && <span className="text-gray-400 font-normal"> (inactiva)</span>}</td>
                  <td className={td}>{v.sends}</td><td className={td}>{v.trials}</td><td className={td}>{v.paid}</td><td className={td}>{pct(v.trials, v.sends)}</td>
                </tr>
              ))}
              {d.variants.length === 0 && <tr><td className={td} colSpan={5}>Se crean en el primer envío.</td></tr>}
            </tbody>
          </table>
        </Card>
        <Card title="Últimas ejecuciones">
          {d.crons.length === 0 ? <p className="text-sm text-gray-500">Aún no se ha ejecutado ningún trabajo.</p> : (
            <table className="w-full">
              <thead><tr className="border-b border-gray-100">{['Trabajo', 'Cuándo', 'Resultado', 'Hechos', 'Errores'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>
                {d.crons.map((r, i) => (
                  <tr key={i} className="border-b border-gray-50" title={r.errorMessage ?? undefined}>
                    <td className={td}>{CRON_LABEL[r.name] ?? r.name}</td><td className={td}>{fecha(r.startedAt)}</td>
                    <td className={`${td} ${r.status === 'failed' ? 'text-red-700 font-bold' : r.status === 'partial' ? 'text-amber-700' : ''}`}>{r.status === 'success' ? 'Bien' : r.status === 'partial' ? 'Parcial' : r.status === 'failed' ? 'Falló' : r.status}</td>
                    <td className={td}>{r.itemsSent}</td><td className={td}>{r.itemsErrors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Últimas respuestas">
          {d.replies.length === 0 ? <p className="text-sm text-gray-500">Ninguna clínica ha respondido todavía.</p> : (
            <ul className="divide-y divide-gray-50">
              {d.replies.map((r) => (
                <li key={r.id} className="py-2 flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate"><span className="font-semibold text-charcoal">{r.clinic}</span> <span className="text-gray-400">({r.country})</span> <span className="text-gray-500">· {r.subject}</span></span>
                  <span className="shrink-0 text-xs text-gray-500">{r.classification ? CLASS_LABEL[r.classification] ?? r.classification : '—'} · {fecha(r.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Registro de eventos" subtitle="Cambios del interruptor y ajustes, pausas automáticas, tope de gasto y acciones manuales">
          {d.events.length === 0 ? <p className="text-sm text-gray-500">Sin eventos todavía.</p> : (
            <ul className="divide-y divide-gray-50 max-h-80 overflow-y-auto">
              {d.events.map((e) => (
                <li key={e.id} className="py-2 text-sm">
                  <p className="text-gray-700">{e.detail ?? e.type}</p>
                  <p className="text-[11px] text-gray-400">{fecha(e.at)} · {e.actor ?? 'sistema'}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Emails de activación de la prueba" subtitle={c.trialActivationEnabled ? 'Activados' : 'Desactivados desde el interruptor'}>
        {d.activation.length === 0 ? <p className="text-sm text-gray-500">Aún no se ha enviado ninguno.</p> : (
          <ul className="divide-y divide-gray-50">
            {d.activation.map((a, i) => (
              <li key={i} className="py-2 flex justify-between text-sm"><span><span className="font-semibold text-charcoal">{a.shop}</span> · {STEP_LABEL[a.step] ?? a.step}</span><span className="text-xs text-gray-500">{fecha(a.at)}</span></li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
