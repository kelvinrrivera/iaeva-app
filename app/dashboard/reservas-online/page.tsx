/**
 * Reservas online: la página pública de la clínica y el widget para su web.
 *
 * Aquí la clínica la activa, elige su dirección y su color, y copia el código para su
 * web. La página usa los mismos servicios, horarios y reglas que el asistente de WhatsApp:
 * no hay una segunda agenda que mantener.
 */

'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Check, Copy, ExternalLink, Globe, Loader2 } from 'lucide-react';

interface Settings {
  slug: string | null;
  suggestedSlug: string | null;
  enabled: boolean;
  live: boolean;
  accentColor: string | null;
  minNoticeMinutes: number;
  horizonDays: number;
  whatsappConnected: boolean;
  checks: { services: number; professionals: number; openingHours: number };
}

const ORIGIN = 'https://app.iaeva.com';
const DEFAULT_ACCENT = '#0369A1';
const NOTICE_OPTIONS = [
  { label: 'Sin antelación mínima', value: 0 },
  { label: '30 minutos', value: 30 },
  { label: '1 hora', value: 60 },
  { label: '2 horas', value: 120 },
  { label: '4 horas', value: 240 },
  { label: '12 horas', value: 720 },
  { label: '1 día', value: 1440 },
  { label: '2 días', value: 2880 },
];
const HORIZON_OPTIONS = [14, 30, 60, 90, 180];

type Snippet = 'link' | 'inline' | 'popup' | 'button' | 'ai';

export default function ReservasOnlinePage() {
  const [s, setS] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [slug, setSlug] = useState('');
  const [accent, setAccent] = useState(DEFAULT_ACCENT);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [tab, setTab] = useState<Snippet>('inline');
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch('/api/shop/booking-page');
      if (r.ok) {
        const data: Settings = await r.json();
        setS(data);
        setSlug(data.slug ?? data.suggestedSlug ?? '');
        setAccent(data.accentColor ?? DEFAULT_ACCENT);
      }
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save(patch: Record<string, unknown>) {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const r = await fetch('/api/shop/booking-page', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError({ field: data.field, message: data.error ?? 'No se pudo guardar.' });
        return;
      }
      setS(data);
      setSlug(data.slug ?? '');
      setAccent(data.accentColor ?? DEFAULT_ACCENT);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } finally {
      setSaving(false);
    }
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      /* El navegador no deja copiar: el código sigue a la vista para seleccionarlo. */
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
  if (!s) return <div className="p-6 text-sm text-muted-foreground">No se pudieron cargar los ajustes.</div>;

  const publicSlug = s.slug ?? slug;
  const url = `${ORIGIN}/c/${publicSlug}`;
  const missing: { text: string; href: string }[] = [];
  if (!s.checks.services) missing.push({ text: 'No hay servicios marcados como reservables.', href: '/dashboard/services' });
  if (!s.checks.openingHours) missing.push({ text: 'Falta el horario de apertura.', href: '/dashboard/settings' });
  if (!s.checks.professionals) missing.push({ text: 'No hay profesionales en el equipo.', href: '/dashboard/team' });

  const snippets: Record<Snippet, { label: string; help: string; code: string }> = {
    inline: {
      label: 'Calendario en tu web',
      help: 'Pega esto donde quieras que aparezca el calendario, por ejemplo en tu página de contacto o de citas.',
      code: `<div data-iaeva-booking="${publicSlug}"></div>\n<script src="${ORIGIN}/widget.js" async></script>`,
    },
    popup: {
      label: 'Botón flotante',
      help: 'Añade un botón fijo abajo a la derecha en todas las páginas. Pégalo antes de </body>.',
      code: `<script src="${ORIGIN}/widget.js" data-clinic="${publicSlug}" data-mode="popup" data-label="Reservar cita" data-color="${accent}" async></script>`,
    },
    button: {
      label: 'Tu propio botón',
      help: 'Convierte cualquier botón o enlace de tu web en «Reservar cita». Incluye el script una vez por página.',
      code: `<a href="${url}" data-iaeva-open="${publicSlug}">Reservar cita</a>\n<script src="${ORIGIN}/widget.js" async></script>`,
    },
    link: {
      label: 'Enlace directo',
      help: 'Para Instagram, Google Business Profile, el estado de WhatsApp o un código QR.',
      code: url,
    },
    ai: {
      label: 'Asistentes de IA',
      help: 'Con esta dirección, ChatGPT, Claude y otros asistentes compatibles con MCP pueden ver tus horarios libres y reservar con las mismas reglas que tu página. Añádela como conector personalizado o dásela a quien te pregunte cómo conectar su asistente.',
      code: `${ORIGIN}/api/mcp/${publicSlug}`,
    },
  };

  return (
    <div className="p-6 max-w-4xl">
      <header className="flex items-center gap-2 mb-1">
        <Globe className="w-5 h-5 text-primary" aria-hidden="true" />
        <h1 className="text-xl font-bold text-charcoal">Reservas online</h1>
      </header>
      <p className="text-sm text-muted-foreground mb-6 max-w-2xl">
        Una página donde tus pacientes eligen servicio, día y hora y reservan solos. Usa tus
        mismos servicios, horarios y agenda que el asistente de WhatsApp, y la confirmación les
        llega por WhatsApp.
      </p>

      {/* ── Estado ─────────────────────────────────────────────────────── */}
      <section className="bg-white border border-gray-200 rounded-2xl p-5 mb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-charcoal">
              {s.live ? 'Tu página está publicada' : s.enabled ? 'Activada, pero no acepta reservas' : 'Tu página está apagada'}
            </h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              {s.live
                ? 'Cualquiera con el enlace puede reservar.'
                : s.enabled
                  ? 'Tu suscripción no está activa. Revisa Plan y facturación.'
                  : 'Actívala cuando hayas revisado servicios y horarios.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={s.enabled}
            disabled={saving}
            onClick={() => save({ enabled: !s.enabled, ...(!s.slug && slug ? { slug } : {}) })}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${s.enabled ? 'bg-primary' : 'bg-gray-300'}`}
          >
            <span className="sr-only">{s.enabled ? 'Apagar la página de reservas' : 'Activar la página de reservas'}</span>
            <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${s.enabled ? 'translate-x-6' : 'translate-x-1'}`} />
          </button>
        </div>

        {s.live && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <code className="text-sm bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 break-all">{url}</code>
            <button type="button" onClick={() => copy(url, 'url')} className="inline-flex items-center gap-1.5 text-sm font-medium px-3 py-2 rounded-lg border border-gray-200 hover:bg-gray-50">
              {copied === 'url' ? <Check className="w-4 h-4 text-emerald-600" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />}
              {copied === 'url' ? 'Copiado' : 'Copiar enlace'}
            </button>
            <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium px-3 py-2 rounded-lg text-primary hover:bg-primary/5">
              <ExternalLink className="w-4 h-4" aria-hidden="true" />Abrir
            </a>
          </div>
        )}

        {missing.length > 0 && (
          <ul className="mt-4 space-y-1.5">
            {missing.map((m) => (
              <li key={m.text} className="flex items-start gap-2 text-sm text-amber-800">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{m.text} <Link href={m.href} className="font-medium underline">Configurar</Link></span>
              </li>
            ))}
          </ul>
        )}
        {!s.whatsappConnected && (
          <p className="mt-3 flex items-start gap-2 text-sm text-amber-800">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>Sin WhatsApp conectado, la reserva se guarda pero el paciente no recibe confirmación ni recordatorios. <Link href="/dashboard/settings?tab=whatsapp" className="font-medium underline">Conectar</Link></span>
          </p>
        )}
      </section>

      {/* ── Ajustes ────────────────────────────────────────────────────── */}
      <section className="bg-white border border-gray-200 rounded-2xl p-5 mb-5">
        <h2 className="text-base font-semibold text-charcoal mb-4">Dirección y aspecto</h2>
        <form
          className="grid gap-5 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ slug, accentColor: accent.toUpperCase() === DEFAULT_ACCENT ? null : accent });
          }}
        >
          <div className="sm:col-span-2">
            <label htmlFor="slug" className="block text-sm font-medium text-charcoal mb-1.5">Dirección de tu página</label>
            <div className="flex items-stretch rounded-lg border border-gray-300 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 overflow-hidden max-w-xl">
              <span className="px-3 flex items-center text-sm text-muted-foreground bg-gray-50 border-r border-gray-300 whitespace-nowrap">app.iaeva.com/c/</span>
              <input
                id="slug"
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                maxLength={48}
                className="flex-1 min-w-0 px-3 py-2 text-sm outline-none"
                aria-invalid={error?.field === 'slug'}
                aria-describedby="slug-help"
              />
            </div>
            <p id="slug-help" className={`text-xs mt-1.5 ${error?.field === 'slug' ? 'text-red-600' : 'text-muted-foreground'}`}>
              {error?.field === 'slug' ? error.message : 'Si la cambias, el enlace anterior deja de funcionar.'}
            </p>
          </div>

          <div>
            <label htmlFor="accent" className="block text-sm font-medium text-charcoal mb-1.5">Color de botones y calendario</label>
            <div className="flex items-center gap-2">
              <input id="accent" type="color" value={accent} onChange={(e) => setAccent(e.target.value.toUpperCase())} className="h-10 w-12 rounded-lg border border-gray-300 cursor-pointer" />
              <input
                value={accent}
                onChange={(e) => setAccent(e.target.value)}
                maxLength={7}
                aria-label="Color en hexadecimal"
                className="w-28 rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono"
              />
              {accent.toUpperCase() !== DEFAULT_ACCENT && (
                <button type="button" onClick={() => setAccent(DEFAULT_ACCENT)} className="text-xs text-primary font-medium">Usar el de IAEVA</button>
              )}
            </div>
            {error?.field === 'accentColor' && <p className="text-xs mt-1.5 text-red-600">{error.message}</p>}
          </div>

          <div className="sm:col-span-2 flex items-center gap-3">
            <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg bg-primary text-white text-sm font-semibold disabled:opacity-60">
              {saving ? 'Guardando…' : 'Guardar cambios'}
            </button>
            {saved && <span className="text-sm text-emerald-700 flex items-center gap-1"><Check className="w-4 h-4" aria-hidden="true" />Guardado</span>}
            {error && !error.field && <span className="text-sm text-red-600">{error.message}</span>}
          </div>
        </form>
      </section>

      <section className="bg-white border border-gray-200 rounded-2xl p-5 mb-5">
        <h2 className="text-base font-semibold text-charcoal mb-1">Cuándo se puede reservar</h2>
        <p className="text-sm text-muted-foreground mb-4">Los horarios libres salen de tu agenda. Esto solo limita qué parte se ofrece online.</p>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="notice" className="block text-sm font-medium text-charcoal mb-1.5">Antelación mínima</label>
            <select
              id="notice"
              value={s.minNoticeMinutes}
              disabled={saving}
              onChange={(e) => save({ minNoticeMinutes: Number(e.target.value) })}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white"
            >
              {NOTICE_OPTIONS.some((o) => o.value === s.minNoticeMinutes) ? null : <option value={s.minNoticeMinutes}>{s.minNoticeMinutes} minutos</option>}
              {NOTICE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <p className="text-xs text-muted-foreground mt-1.5">Evita que alguien reserve para dentro de diez minutos.</p>
          </div>
          <div>
            <label htmlFor="horizon" className="block text-sm font-medium text-charcoal mb-1.5">Hasta cuántos días vista</label>
            <select
              id="horizon"
              value={s.horizonDays}
              disabled={saving}
              onChange={(e) => save({ horizonDays: Number(e.target.value) })}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white"
            >
              {HORIZON_OPTIONS.includes(s.horizonDays) ? null : <option value={s.horizonDays}>{s.horizonDays} días</option>}
              {HORIZON_OPTIONS.map((d) => <option key={d} value={d}>{d} días</option>)}
            </select>
          </div>
        </div>
      </section>

      {/* ── Código para la web ─────────────────────────────────────────── */}
      <section className="bg-white border border-gray-200 rounded-2xl p-5">
        <h2 className="text-base font-semibold text-charcoal mb-1">Añádela a tu web</h2>
        <p className="text-sm text-muted-foreground mb-4">
          Funciona en WordPress, Wix, Squarespace, Webflow o cualquier web donde puedas pegar HTML.
          {!s.live && ' El código funcionará en cuanto actives la página.'}
        </p>
        <div className="flex flex-wrap gap-1 mb-3" role="tablist" aria-label="Forma de integrarla">
          {(Object.keys(snippets) as Snippet[]).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${tab === k ? 'bg-primary text-white' : 'text-gray-600 hover:bg-gray-100'}`}
            >
              {snippets[k].label}
            </button>
          ))}
        </div>
        <p className="text-sm text-charcoal mb-2">{snippets[tab].help}</p>
        <div className="relative">
          <pre className="text-xs bg-slate-900 text-slate-100 rounded-xl p-4 pr-28 overflow-x-auto whitespace-pre-wrap break-all"><code>{snippets[tab].code}</code></pre>
          <button
            type="button"
            onClick={() => copy(snippets[tab].code, tab)}
            className="absolute top-2.5 right-2.5 inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-md bg-white/10 text-white hover:bg-white/20"
          >
            {copied === tab ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
            {copied === tab ? 'Copiado' : 'Copiar'}
          </button>
        </div>
      </section>
    </div>
  );
}
