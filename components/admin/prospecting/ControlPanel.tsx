'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import LocalTime from '@/components/ui/LocalTime';
import { Power, Pause, Play, Search, Eye } from 'lucide-react';
import { prospectingAction } from './api';

type Mode = 'ON' | 'PAUSED' | 'OFF';
type Settings = { countries: string[]; monthlyBudgetUsd: number; dailyCapMax: number; trialActivationEnabled: boolean };
type Preview = { to: string | null; clinic: string; country: string; variant: string; subject: string; text: string };

const COUNTRY_NAMES: Record<string, string> = { MX: 'México', CO: 'Colombia', CL: 'Chile', AR: 'Argentina', PE: 'Perú' };

const MODES: Array<{ mode: Mode; label: string; help: string; icon: typeof Power; active: string }> = [
  { mode: 'ON', label: 'Encendido', help: 'Busca clínicas, envía la secuencia y el agente contesta.', icon: Play, active: 'bg-emerald-600 text-white border-emerald-600' },
  { mode: 'PAUSED', label: 'En pausa', help: 'No sale ningún email de la secuencia. Sigue buscando clínicas y contestando a quien escribe.', icon: Pause, active: 'bg-amber-500 text-white border-amber-500' },
  { mode: 'OFF', label: 'Apagado', help: 'No hace nada. Solo registra respuestas y atiende bajas.', icon: Power, active: 'bg-gray-700 text-white border-gray-700' },
];

export default function ControlPanel({
  mode, modeReason, updatedBy, updatedAt, settings, countryOptions,
}: {
  mode: Mode; modeReason: string | null; updatedBy: string | null; updatedAt: string;
  settings: Settings; countryOptions: readonly string[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState<Settings>(settings);
  const [previews, setPreviews] = useState<Preview[] | null>(null);

  const run = (body: Record<string, unknown>, done?: (r: Record<string, unknown>) => void) =>
    start(async () => {
      setError(null);
      setNotice(null);
      try {
        const r = await prospectingAction(body);
        done?.(r);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    });

  const changeMode = (next: Mode) => {
    if (next === mode) return;
    if (next === 'ON' && !window.confirm('Al encender, el motor envía emails reales a clínicas en horario laboral. ¿Encender?')) return;
    const reason = next === 'ON' ? '' : window.prompt('Motivo (opcional):') ?? '';
    run({ action: 'setMode', mode: next, reason });
  };

  const dirty = JSON.stringify(form) !== JSON.stringify(settings);
  const toggleCountry = (c: string) =>
    setForm((f) => ({ ...f, countries: f.countries.includes(c) ? f.countries.filter((x) => x !== c) : [...f.countries, c] }));

  return (
    <section className="bg-white border border-gray-200 rounded-2xl p-5 space-y-5" aria-busy={pending}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-black text-charcoal">Interruptor del motor</h2>
          <p className="text-xs text-gray-500 mt-1">
            {modeReason ? `${modeReason} · ` : ''}último cambio <LocalTime date={updatedAt} options={{ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }} />
            {updatedBy ? ` por ${updatedBy}` : ''}
          </p>
        </div>
        <div role="radiogroup" aria-label="Modo del motor" className="flex gap-2">
          {MODES.map((m) => {
            const Icon = m.icon;
            const on = m.mode === mode;
            return (
              <button
                key={m.mode}
                role="radio"
                aria-checked={on}
                disabled={pending}
                onClick={() => changeMode(m.mode)}
                title={m.help}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl border text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-500 disabled:opacity-60 ${on ? m.active : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400'}`}
              >
                <Icon className="w-4 h-4" aria-hidden />
                {m.label}
              </button>
            );
          })}
        </div>
      </div>
      <p className="text-sm text-gray-600">{MODES.find((m) => m.mode === mode)?.help}</p>

      <div className="grid md:grid-cols-2 gap-5 border-t border-gray-100 pt-5">
        <fieldset>
          <legend className="text-xs font-semibold text-gray-500 mb-2">Países (España nunca)</legend>
          <div className="flex flex-wrap gap-2">
            {countryOptions.map((c) => (
              <label key={c} className={`px-3 py-1.5 rounded-lg border text-sm cursor-pointer ${form.countries.includes(c) ? 'border-fuchsia-400 bg-fuchsia-50 text-fuchsia-800 font-semibold' : 'border-gray-200 text-gray-600'}`}>
                <input type="checkbox" className="sr-only" checked={form.countries.includes(c)} onChange={() => toggleCountry(c)} />
                {COUNTRY_NAMES[c] ?? c}
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2 mt-4 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={form.trialActivationEnabled}
              onChange={(e) => setForm((f) => ({ ...f, trialActivationEnabled: e.target.checked }))}
            />
            Emails de activación de la prueba (bienvenida, WhatsApp, servicios, primera cita, renovación)
          </label>
        </fieldset>
        <div className="grid grid-cols-2 gap-4">
          <label className="text-xs font-semibold text-gray-500">
            Tope de gasto mensual (USD)
            <input
              type="number" min={0} max={1000} step={1} value={form.monthlyBudgetUsd}
              onChange={(e) => setForm((f) => ({ ...f, monthlyBudgetUsd: Number(e.target.value) }))}
              className="mt-1 w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-charcoal"
            />
          </label>
          <label className="text-xs font-semibold text-gray-500">
            Tope de envíos al día
            <input
              type="number" min={1} max={150} step={1} value={form.dailyCapMax}
              onChange={(e) => setForm((f) => ({ ...f, dailyCapMax: Number(e.target.value) }))}
              className="mt-1 w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-charcoal"
            />
            <span className="block font-normal text-gray-400 mt-1">El calentamiento empieza en 20 y sube 5 al día hasta este tope (máx. 150).</span>
          </label>
          <div className="col-span-2 flex gap-2">
            <button
              disabled={!dirty || pending}
              onClick={() => run({ action: 'updateSettings', settings: form }, () => setNotice('Ajustes guardados.'))}
              className="px-4 py-2 rounded-xl bg-charcoal text-white text-sm font-bold disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-500"
            >
              Guardar ajustes
            </button>
            {dirty && (
              <button onClick={() => setForm(settings)} className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600">
                Descartar
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-5">
        <button
          disabled={pending}
          onClick={() => run({ action: 'preview' }, (r) => setPreviews((r.previews as Preview[]) ?? []))}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:border-gray-400 disabled:opacity-60"
        >
          <Eye className="w-4 h-4" aria-hidden /> Ver los próximos emails (sin enviar)
        </button>
        <button
          disabled={pending || mode === 'OFF'}
          onClick={() => {
            if (window.confirm('Buscar clínicas ahora gasta saldo de DataForSEO (unos céntimos por búsqueda). ¿Seguir?')) {
              run({ action: 'discoverNow' }, (r) => setNotice(`Búsqueda hecha: ${String(r.added ?? 0)} clínicas nuevas, ${String(r.eligible ?? 0)} en cola.`));
            }
          }}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:border-gray-400 disabled:opacity-60"
        >
          <Search className="w-4 h-4" aria-hidden /> Buscar clínicas ahora
        </button>
        {pending && <span className="text-sm text-gray-400 self-center">Trabajando…</span>}
      </div>

      {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{notice}</p>}

      {previews && (
        <div className="space-y-3">
          {previews.length === 0 ? (
            <p className="text-sm text-gray-500">No hay clínicas esperando envío ahora mismo.</p>
          ) : (
            previews.map((p, i) => (
              <article key={i} className="border border-gray-200 rounded-xl p-4">
                <p className="text-xs text-gray-400">Para {p.to} · {p.clinic} ({p.country}) · variante {p.variant}</p>
                <p className="text-sm font-bold text-charcoal mt-1">{p.subject}</p>
                <pre className="mt-2 text-sm text-gray-700 whitespace-pre-wrap font-sans">{p.text}</pre>
              </article>
            ))
          )}
        </div>
      )}
    </section>
  );
}
