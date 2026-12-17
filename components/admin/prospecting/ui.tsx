import Link from 'next/link';

export const th = 'text-left text-[11px] font-semibold text-gray-500 py-2 pr-4';
export const td = 'py-2 pr-4 text-sm text-gray-700 tabular-nums';
export const fecha = (d: Date) => d.toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1)} %` : '—');

export const STATUS_LABEL: Record<string, string> = {
  NEW: 'Nueva', INELIGIBLE: 'No apta', QUEUED: 'En cola', IN_SEQUENCE: 'En secuencia', REPLIED: 'Respondió',
  TRIAL: 'En prueba', PAYING: 'De pago', DONE: 'Secuencia terminada', SUPPRESSED: 'Baja',
};

export const CLASS_LABEL: Record<string, string> = {
  interested: 'Interesada', question: 'Pregunta', not_now: 'Ahora no', unsubscribe: 'Baja',
  wrong_person: 'Otra persona', auto_reply: 'Respuesta automática',
};

export function SubNav({ current }: { current: 'resumen' | 'clinicas' | 'bajas' }) {
  const tabs = [
    { key: 'resumen', href: '/admin/prospeccion', label: 'Resumen y control' },
    { key: 'clinicas', href: '/admin/prospeccion/clinicas', label: 'Clínicas' },
    { key: 'bajas', href: '/admin/prospeccion/bajas', label: 'Bajas' },
  ] as const;
  return (
    <nav aria-label="Secciones de prospección" className="flex gap-1 border-b border-gray-200">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === current ? 'page' : undefined}
          className={`px-4 py-2 text-sm font-semibold -mb-px border-b-2 ${t.key === current ? 'border-fuchsia-600 text-charcoal' : 'border-transparent text-gray-500 hover:text-charcoal'}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="bg-white border border-gray-200 rounded-2xl p-5">
      <h2 className="text-sm font-black text-charcoal">{title}</h2>
      {subtitle && <p className="text-xs text-gray-400 mt-0.5">{subtitle}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: 'success' | 'warning' | 'danger' }) {
  const t = tone === 'success' ? 'border-emerald-200 bg-emerald-50/40'
    : tone === 'warning' ? 'border-amber-200 bg-amber-50/40'
    : tone === 'danger' ? 'border-red-200 bg-red-50/40' : 'border-gray-200';
  return (
    <div className={`p-4 bg-white border ${t} rounded-2xl`}>
      <p className="text-xs font-semibold text-gray-500">{label}</p>
      <p className="text-2xl font-black text-charcoal mt-1 tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-gray-400 mt-1">{hint}</p>}
    </div>
  );
}

/** Barras de una sola serie por día, con aviso al pasar el ratón y tabla equivalente para lectores. */
export function DayBars({ title, points, unit }: { title: string; points: Array<{ day: string; value: number }>; unit: string }) {
  const max = Math.max(1, ...points.map((p) => p.value));
  const label = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  return (
    <figure>
      <figcaption className="text-xs font-semibold text-gray-500 mb-2">{title}</figcaption>
      <div className="flex items-end gap-[2px] h-28 border-b border-gray-200" aria-hidden>
        {points.map((p) => (
          <div key={p.day} className="group relative flex-1 h-full flex items-end">
            <div
              className="w-full bg-teal-600 rounded-t-[4px] group-hover:bg-teal-700"
              style={{ height: p.value ? `${Math.max(3, (p.value / max) * 100)}%` : '0' }}
            />
            <div className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1 hidden group-hover:block whitespace-nowrap rounded-md bg-charcoal px-2 py-1 text-[11px] text-white z-10">
              {label(p.day)}: {p.value} {unit}
            </div>
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[10px] text-gray-400 mt-1" aria-hidden>
        <span>{label(points[0].day)}</span>
        <span>máx. {max}</span>
        <span>{label(points[points.length - 1].day)}</span>
      </div>
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>{points.map((p) => <tr key={p.day}><th>{label(p.day)}</th><td>{p.value}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}
