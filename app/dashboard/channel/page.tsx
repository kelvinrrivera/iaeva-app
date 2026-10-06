/**
 * Salud del canal de WhatsApp (T43).
 *
 * Qué está fallando, desde cuándo, y qué hacer. Es la pantalla que se mira cuando los
 * mensajes dejan de salir.
 *
 * ## Por qué cada incidente lleva una acción
 *
 * Un panel que dice «error de conexión» obliga a llamar a soporte. Uno que dice «vuelve a
 * conectar WhatsApp desde Ajustes» lo resuelve la clínica sola. Por eso `action` es
 * obligatorio en el modelo: un incidente sin acción deja a alguien mirando un error rojo.
 *
 * ## El estado guardado no prueba conectividad
 *
 * Se muestra cuándo fue la última comprobación. Un panel que dice «todo bien» sin decir de
 * cuándo es ese «bien» invita a confiar en un dato de hace horas.
 */

'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Signal, Loader2, AlertTriangle, CheckCircle2, RefreshCw, Clock,
} from 'lucide-react';

interface Incident {
  id: string;
  cause: string;
  severity: string;
  displayPhone: string | null;
  action: string;
  occurrences: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

const CAUSE_LABEL: Record<string, string> = {
  token_revoked: 'Acceso caducado',
  number_restricted: 'Número restringido por Meta',
  template_rejected: 'Plantilla rechazada',
  transport_down: 'Sin conexión con Meta',
  subscription_lost: 'Webhook desconectado',
  payment_missing: 'Falta método de pago',
  not_verified: 'Negocio sin verificar',
  not_configured: 'WhatsApp sin conectar',
};

export default function ChannelHealthPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [canSend, setCanSend] = useState(true);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [staleCheck, setStaleCheck] = useState(false);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch('/api/whatsapp/health');
      if (r.ok) {
        const d = await r.json();
        setIncidents(d.incidents ?? []);
        setCanSend(!!d.canSend);
        setLastCheckedAt(d.lastCheckedAt ?? null);
        setStaleCheck(!!d.staleCheck);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const checkNow = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      const r = await fetch('/api/whatsapp/health', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ force: true }),
      });

      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        setError(e?.detail ?? 'No se pudo comprobar el estado.');
      }
      await load();
    } finally {
      setChecking(false);
    }
  }, [load]);

  const criticos = incidents.filter((i) => i.severity === 'critical');

  return (
    <div className="p-6 max-w-4xl">
      <header className="flex items-center justify-between gap-4 mb-1">
        <div className="flex items-center gap-2">
          <Signal className="w-5 h-5 text-primary" aria-hidden="true" />
          <h1 className="text-xl font-bold text-charcoal">Estado de WhatsApp</h1>
        </div>
        <button
          onClick={checkNow}
          disabled={checking}
          className="flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50 disabled:opacity-40"
        >
          {checking
            ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            : <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
          Comprobar ahora
        </button>
      </header>

      {/* Cuándo se comprobó. Un «todo bien» sin fecha invita a confiar en un dato viejo. */}
      <p className="text-xs text-muted-foreground mb-6">
        {lastCheckedAt
          ? `Última comprobación: ${new Date(lastCheckedAt).toLocaleString('es-DO')}`
          : 'Todavía no se ha comprobado.'}
        {staleCheck && ' · Puede estar desactualizado.'}
      </p>

      {error && (
        <p className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4">
          {error}
        </p>
      )}

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          Cargando…
        </p>
      ) : (
        <>
          {/* Lo primero: ¿pueden salir mensajes? Es la única pregunta que importa. */}
          <div
            className={`flex items-start gap-3 rounded-2xl px-4 py-3 mb-5 ${
              canSend
                ? 'bg-emerald-50 border border-emerald-200'
                : 'bg-red-50 border border-red-200'
            }`}
          >
            {canSend ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div>
              <p className={`font-semibold text-sm ${canSend ? 'text-emerald-900' : 'text-red-900'}`}>
                {canSend
                  ? 'Los mensajes están saliendo'
                  : 'Los mensajes NO están saliendo'}
              </p>
              {!canSend && criticos[0] && (
                <p className="text-sm text-red-800 mt-0.5">{criticos[0].action}</p>
              )}
            </div>
          </div>

          {incidents.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No hay incidentes abiertos.
            </p>
          ) : (
            <ul className="space-y-3">
              {incidents.map((i) => (
                <li
                  key={i.id}
                  className={`bg-white rounded-2xl border p-4 ${
                    i.severity === 'critical' ? 'border-red-200' : 'border-amber-200'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        i.severity === 'critical' ? 'text-red-600' : 'text-amber-600'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="font-medium text-sm text-charcoal">
                        {CAUSE_LABEL[i.cause] ?? i.cause}
                        {i.displayPhone && (
                          <span className="font-normal text-muted-foreground">
                            {' '}· {i.displayPhone}
                          </span>
                        )}
                      </p>

                      {/* La acción, que es para lo que se abre esta pantalla. */}
                      <p className="text-sm text-charcoal mt-1">{i.action}</p>

                      <p className="flex items-center gap-1 text-xs text-muted-foreground mt-2">
                        <Clock className="w-3 h-3" aria-hidden="true" />
                        Desde el {new Date(i.firstSeenAt).toLocaleString('es-DO')}
                        {i.occurrences > 1 && ` · visto ${i.occurrences} veces`}
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
