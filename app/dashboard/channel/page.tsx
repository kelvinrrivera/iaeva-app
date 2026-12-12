'use client';

/**
 * Estado de WhatsApp (T43, ampliada 2026-12-12).
 *
 * Responde a lo que una clínica quiere saber de su canal, en este orden:
 *
 *  1. ¿Mis pacientes reciben respuesta? ¿Salen los recordatorios? Son dos preguntas
 *     distintas: una cuenta sin método de pago responde a quien escribe pero no puede
 *     iniciar conversaciones. Mezclarlas en un solo «funciona / no funciona» escondía
 *     justo ese caso.
 *  2. ¿Qué número tengo conectado y cómo lo ve Meta? (nombre, calidad, límite diario).
 *  3. ¿Cómo está la cuenta? (verificación, pago, revisión).
 *  4. ¿Qué ha pasado esta semana? (recibidos, respondidos, entregas, cola, sin respuesta).
 *
 * Los datos de Meta son una foto con fecha que se toma en «Comprobar ahora»: la página no
 * pregunta a Meta en cada carga. Cada bloque dice de cuándo es lo que muestra.
 *
 * ## Por qué cada incidente lleva una acción
 *
 * Un incidente sin acción deja a alguien mirando un error rojo. El modelo la exige.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  Signal, Loader2, AlertTriangle, CheckCircle2, RefreshCw, Clock, CircleHelp, ChevronDown,
} from 'lucide-react';

// ─── Tipos de la API ──────────────────────────────────────────────────────────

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

type SendState = 'available' | 'limited' | 'blocked' | 'unknown';

interface Problem { code: number | null; description: string; solution: string | null }

interface Snapshot {
  checkedAt: string;
  phone: {
    displayNumber: string | null;
    displayName: string | null;
    nameApproved: boolean;
    nameStatus: string | null;
    quality: 'high' | 'medium' | 'low' | 'unknown';
    connected: boolean;
    status: string | null;
    mode: 'cloud_api' | 'coexistence' | 'unknown';
    dailyConversationLimit: number | 'unlimited' | null;
    throughput: string | null;
    officialBusinessAccount: boolean;
    canSend: SendState;
    problems: Problem[];
  } | null;
  account: {
    name: string | null;
    ownerBusiness: string | null;
    businessVerified: boolean;
    verificationStatus: string | null;
    reviewApproved: boolean;
    reviewStatus: string | null;
    active: boolean;
    paymentProblem: boolean;
    canSend: SendState;
    problems: Problem[];
  } | null;
  webhook: { ourAppSubscribed: boolean | null; otherApps: string[] };
  errors: string[];
}

interface Overview {
  windowDays: number;
  connection: {
    provider: string;
    phoneNumber: string | null;
    phoneNumberId: string | null;
    accountId: string | null;
    enabled: boolean;
    coexistence: boolean;
    connectedSince: string | null;
  };
  activity: {
    received: number;
    replied: number;
    unanswered: number;
    lastReceivedAt: string | null;
    lastRepliedAt: string | null;
  };
  delivery: { sent: number; delivered: number; read: number; failed: number };
  queue: { pending: number; uncertain: number; failed: number };
  templates: { approved: number; pending: number; rejected: number; other: number };
}

interface Usage { plan: string; messages: number; maxMessages: number | null }

// ─── Textos ───────────────────────────────────────────────────────────────────

const CAUSE_LABEL: Record<string, string> = {
  token_revoked: 'Acceso caducado',
  number_restricted: 'Número restringido por Meta',
  template_rejected: 'Plantilla rechazada',
  transport_down: 'Sin conexión con Meta',
  subscription_lost: 'Webhook desconectado',
  payment_missing: 'Falta método de pago',
  not_verified: 'Negocio sin verificar',
  not_configured: 'WhatsApp sin conectar',
  assistant_unavailable: 'El asistente no está respondiendo',
};

const QUALITY_TEXT: Record<string, { label: string; bars: number; tone: string; help: string }> = {
  high: {
    label: 'Alta', bars: 3, tone: 'bg-emerald-600',
    help: 'Los pacientes no están bloqueando ni denunciando tus mensajes.',
  },
  medium: {
    label: 'Media', bars: 2, tone: 'bg-amber-500',
    help: 'Algunos pacientes han bloqueado o denunciado mensajes. Revisa los avisos que envías.',
  },
  low: {
    label: 'Baja', bars: 1, tone: 'bg-red-600',
    help: 'Meta puede reducir tu límite diario. Envía menos avisos y solo a quien los espera.',
  },
  unknown: {
    label: 'Sin datos', bars: 0, tone: 'bg-gray-300',
    help: 'Meta aún no tiene suficientes mensajes para valorar la calidad.',
  },
};

// ─── Utilidades ───────────────────────────────────────────────────────────────

function formatPhone(raw: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  // Plan de numeración norteamericano (EE. UU., República Dominicana…): +1 809-555-0100.
  if (digits.length === 11 && digits.startsWith('1')) {
    return `+1 ${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return `+${digits}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('es-DO', { dateStyle: 'medium', timeStyle: 'short' });
}

function relative(iso: string | null): string {
  if (!iso) return 'nunca';
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'hace un momento';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'ayer' : `hace ${days} días`;
}

function formatLimit(limit: number | 'unlimited' | null): string {
  if (limit === null) return 'Meta no lo indica';
  if (limit === 'unlimited') return 'Sin límite';
  return `${limit.toLocaleString('es-DO')} conversaciones al día`;
}

function pct(part: number, total: number): string {
  if (total === 0) return '—';
  return `${Math.round((part / total) * 100)} %`;
}

// ─── Estado de las dos franjas ────────────────────────────────────────────────

type Lane = { state: 'ok' | 'problem' | 'unknown'; title: string; detail: string };

function replyLane(snapshot: Snapshot | null, overview: Overview | null, incidents: Incident[]): Lane {
  const title = 'Responder a pacientes';
  if (!overview?.connection.phoneNumberId) {
    return { state: 'problem', title, detail: 'No hay ningún número conectado.' };
  }
  const restricted = incidents.find((i) => ['token_revoked', 'number_restricted', 'not_configured'].includes(i.cause));
  if (restricted) return { state: 'problem', title, detail: restricted.action };
  const aiDown = incidents.find((i) => i.cause === 'assistant_unavailable');
  if (aiDown) {
    return {
      state: 'problem', title,
      detail: 'Los mensajes llegan, pero el asistente no consigue generar respuestas: los pacientes reciben una disculpa. Atiéndelos desde Conversaciones.',
    };
  }
  if (!snapshot?.phone) {
    return { state: 'unknown', title, detail: 'Pulsa «Comprobar ahora» para consultar a Meta.' };
  }
  if (!snapshot.phone.connected) {
    return { state: 'problem', title, detail: 'El número no está conectado en Meta todavía.' };
  }
  if (snapshot.phone.canSend === 'blocked') {
    return { state: 'problem', title, detail: 'Meta ha bloqueado el número.' };
  }
  if (snapshot.webhook.ourAppSubscribed === false) {
    return { state: 'problem', title, detail: 'Los mensajes de los pacientes no están llegando a IAEVA.' };
  }
  if (!overview.connection.enabled) {
    return { state: 'problem', title, detail: 'El asistente está desactivado para esta clínica.' };
  }
  return { state: 'ok', title, detail: 'El asistente recibe los mensajes y puede contestar.' };
}

function noticeLane(snapshot: Snapshot | null, canSend: boolean, incidents: Incident[]): Lane {
  const title = 'Enviar avisos y recordatorios';
  if (snapshot?.account?.paymentProblem) {
    return {
      state: 'problem', title,
      detail: 'Meta no acepta el método de pago de la cuenta. Hasta corregirlo no salen recordatorios ni confirmaciones.',
    };
  }
  if (!canSend) {
    const blocking = incidents.find((i) => i.severity === 'critical');
    return { state: 'problem', title, detail: blocking?.action ?? 'Hay un incidente que impide enviar.' };
  }
  if (snapshot?.account?.canSend === 'blocked') {
    return { state: 'problem', title, detail: 'Meta ha bloqueado los envíos desde la cuenta.' };
  }
  if (!snapshot?.account) {
    return { state: 'unknown', title, detail: 'Pulsa «Comprobar ahora» para consultar a Meta.' };
  }
  if (snapshot.account.canSend === 'limited') {
    return { state: 'ok', title, detail: 'Se pueden enviar, con límites que ha puesto Meta.' };
  }
  return { state: 'ok', title, detail: 'Los recordatorios y confirmaciones pueden salir.' };
}

function LaneBlock({ lane }: { lane: Lane }) {
  const styles = {
    ok: { box: 'bg-emerald-50 border-emerald-200', title: 'text-emerald-950', text: 'text-emerald-900', Icon: CheckCircle2, icon: 'text-emerald-700' },
    problem: { box: 'bg-red-50 border-red-200', title: 'text-red-950', text: 'text-red-900', Icon: AlertTriangle, icon: 'text-red-700' },
    unknown: { box: 'bg-white border-border', title: 'text-charcoal', text: 'text-muted-foreground', Icon: CircleHelp, icon: 'text-gray-500' },
  }[lane.state];
  const { Icon } = styles;

  return (
    <div className={`flex items-start gap-3 rounded-2xl border px-4 py-4 ${styles.box}`}>
      <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${styles.icon}`} aria-hidden="true" />
      <div>
        <p className={`font-semibold text-sm ${styles.title}`}>
          {lane.title}
          <span className="sr-only">: {lane.state === 'ok' ? 'funciona' : lane.state === 'problem' ? 'con problemas' : 'sin comprobar'}</span>
        </p>
        <p className={`text-sm mt-0.5 ${styles.text}`}>{lane.detail}</p>
      </div>
    </div>
  );
}

// ─── Piezas ───────────────────────────────────────────────────────────────────

function QualityMeter({ quality }: { quality: keyof typeof QUALITY_TEXT }) {
  const q = QUALITY_TEXT[quality] ?? QUALITY_TEXT.unknown;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="inline-flex gap-0.5" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <span key={n} className={`h-3 w-1.5 rounded-sm ${n <= q.bars ? q.tone : 'bg-gray-200'}`} />
        ))}
      </span>
      <span>{q.label}</span>
    </span>
  );
}

function Row({ term, children, hint }: { term: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="py-2.5 sm:grid sm:grid-cols-[13rem_1fr] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="text-sm text-charcoal mt-0.5 sm:mt-0">
        {children}
        {hint && <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>}
      </dd>
    </div>
  );
}

function YesNo({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <span className={ok ? 'text-emerald-800' : 'text-amber-800'}>
      {ok ? yes : no}
    </span>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="bg-white rounded-2xl border border-border px-5 py-4">
      <div className="flex items-baseline justify-between gap-3 mb-1">
        <h2 className="text-base font-semibold text-charcoal">{title}</h2>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  );
}

// ─── Página ───────────────────────────────────────────────────────────────────

export default function ChannelHealthPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [canSend, setCanSend] = useState(true);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [staleCheck, setStaleCheck] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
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
        setSnapshot(d.snapshot ?? null);
        setOverview(d.overview ?? null);
        setUsage(d.usage ?? null);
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
        setError(e?.detail ?? 'No se pudo comprobar el estado con Meta. Vuelve a intentarlo en unos minutos.');
      }
      await load();
    } finally {
      setChecking(false);
    }
  }, [load]);

  // Primera visita sin foto de Meta: se consulta sola una vez, en vez de pedir al
  // usuario que pulse un botón para ver lo básico. Si falla (p. ej. sin permiso), en
  // silencio: la página ya explica cómo comprobarlo a mano.
  const autoChecked = useRef(false);
  useEffect(() => {
    if (loading || snapshot || !overview?.connection.phoneNumberId || autoChecked.current) return;
    autoChecked.current = true;
    (async () => {
      setChecking(true);
      try {
        await fetch('/api/whatsapp/health', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ force: true }),
        });
        await load();
      } catch {
        /* se queda el aviso de «Comprobar ahora» */
      } finally {
        setChecking(false);
      }
    })();
  }, [loading, snapshot, overview, load]);

  const phone = snapshot?.phone ?? null;
  const account = snapshot?.account ?? null;
  const number = phone?.displayNumber ?? formatPhone(overview?.connection.phoneNumber ?? null);
  const reply = replyLane(snapshot, overview, incidents);
  const notices = noticeLane(snapshot, canSend, incidents);
  const snapshotNote = snapshot ? `Datos de Meta de ${relative(snapshot.checkedAt)}` : 'Sin consultar a Meta';

  return (
    <div className="p-6 max-w-5xl">
      <header className="flex flex-wrap items-center justify-between gap-4 mb-1">
        <div className="flex items-center gap-2">
          <Signal className="w-5 h-5 text-primary" aria-hidden="true" />
          <h1 className="text-xl font-bold text-charcoal">Estado de WhatsApp</h1>
        </div>
        <button
          onClick={checkNow}
          disabled={checking}
          className="flex items-center gap-1.5 text-sm font-medium px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-gray-50 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {checking
            ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            : <RefreshCw className="w-4 h-4" aria-hidden="true" />}
          {checking ? 'Comprobando…' : 'Comprobar ahora'}
        </button>
      </header>

      {/* Cuándo se comprobó. Un «todo bien» sin fecha invita a confiar en un dato viejo. */}
      <p className="text-sm text-muted-foreground mb-6">
        {lastCheckedAt
          ? `Última comprobación ${relative(lastCheckedAt)} (${formatDate(lastCheckedAt)}).`
          : 'Todavía no se ha comprobado.'}
        {staleCheck && ' Puede estar desactualizado.'}
      </p>

      {error && (
        <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4">
          {error}
        </p>
      )}

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          Cargando…
        </p>
      ) : (
        <div className="space-y-5">
          {/* Las dos preguntas que importan, por separado. */}
          <div className="grid gap-3 md:grid-cols-2">
            <LaneBlock lane={reply} />
            <LaneBlock lane={notices} />
          </div>

          {/* El número: la identidad del canal. */}
          {number ? (
            <section className="px-1 pt-2" aria-labelledby="numero">
              <h2 id="numero" className="sr-only">Número conectado</h2>
              <p className="text-3xl sm:text-4xl font-semibold tracking-tight text-charcoal tabular-nums">
                {number}
              </p>
              <p className="text-sm text-muted-foreground mt-1">
                {phone?.displayName
                  ? <>Los pacientes ven el nombre <span className="text-charcoal font-medium">{phone.displayName}</span>
                    {phone.nameApproved ? ', aprobado por Meta.' : ', pendiente de aprobación por Meta.'}</>
                  : 'Número conectado a esta clínica.'}
              </p>

              {phone && (
                <dl className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="text-xs text-muted-foreground">Calidad</dt>
                    <dd className="text-sm text-charcoal mt-1"><QualityMeter quality={phone.quality} /></dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Límite diario</dt>
                    <dd className="text-sm text-charcoal mt-1">{formatLimit(phone.dailyConversationLimit)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Modalidad</dt>
                    <dd className="text-sm text-charcoal mt-1">
                      {phone.mode === 'coexistence'
                        ? 'Compartido con la app WhatsApp Business'
                        : phone.mode === 'cloud_api' ? 'Solo IAEVA (Cloud API)' : 'Desconocida'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Conectado</dt>
                    <dd className="text-sm text-charcoal mt-1">
                      {overview?.connection.connectedSince ? formatDate(overview.connection.connectedSince) : '—'}
                    </dd>
                  </div>
                </dl>
              )}
              {phone && (
                <p className="text-xs text-muted-foreground mt-3 max-w-prose">
                  {QUALITY_TEXT[phone.quality]?.help} El límite diario cuenta las conversaciones
                  que inicia la clínica (recordatorios, avisos); responder a quien escribe no lo consume.
                </p>
              )}
            </section>
          ) : (
            <section className="bg-white rounded-2xl border border-border px-5 py-4">
              <p className="text-sm text-charcoal font-medium">No hay ningún número de WhatsApp conectado.</p>
              <p className="text-sm text-muted-foreground mt-1">
                Conéctalo para que el asistente pueda atender a tus pacientes.
              </p>
              <Link href="/dashboard/settings" className="inline-block mt-3 text-sm font-medium text-primary hover:underline">
                Conectar WhatsApp
              </Link>
            </section>
          )}

          {snapshot && snapshot.errors.length > 0 && (
            <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
              En la última comprobación Meta no respondió sobre:{' '}
              {snapshot.errors.map((e) => ({ phone: 'el número', account: 'la cuenta', webhook: 'la recepción de mensajes' }[e] ?? e)).join(', ')}.
              Esos datos pueden faltar o ser de una comprobación anterior.
            </p>
          )}

          <div className="grid gap-5 lg:grid-cols-2">
            <Section title="Cuenta de WhatsApp Business" note={snapshotNote}>
              {account ? (
                <dl className="divide-y divide-border">
                  <Row term="Cuenta">{account.name ?? '—'}</Row>
                  <Row term="Negocio en Meta">{account.ownerBusiness ?? '—'}</Row>
                  <Row
                    term="Verificación del negocio"
                    hint={account.businessVerified ? undefined : 'Sin verificar, Meta limita a cuántos pacientes nuevos puedes escribir.'}
                  >
                    <YesNo ok={account.businessVerified} yes="Verificado" no="Sin verificar" />
                  </Row>
                  <Row term="Revisión de la cuenta">
                    <YesNo ok={account.reviewApproved} yes="Aprobada" no={account.reviewStatus === 'PENDING' ? 'En revisión' : 'No aprobada'} />
                  </Row>
                  <Row
                    term="Método de pago"
                    hint={account.paymentProblem ? 'Añádelo o corrígelo en el centro de facturación de Meta.' : undefined}
                  >
                    <YesNo ok={!account.paymentProblem} yes="Sin problemas" no="Con problemas" />
                  </Row>
                  {account.problems.filter((p) => p.code !== 141006).map((p, i) => (
                    <Row key={i} term="Aviso de Meta" hint={p.solution ?? undefined}>
                      <span className="text-amber-800">{p.description}</span>
                    </Row>
                  ))}
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground py-2">
                  Pulsa «Comprobar ahora» para ver los datos de la cuenta.
                </p>
              )}
            </Section>

            <Section title={`Últimos ${overview?.windowDays ?? 7} días`}>
              {overview ? (
                <dl className="divide-y divide-border">
                  <Row term="Mensajes de pacientes" hint={`El último, ${relative(overview.activity.lastReceivedAt)}.`}>
                    {overview.activity.received.toLocaleString('es-DO')} recibidos
                  </Row>
                  <Row term="Respuestas del asistente" hint={`La última, ${relative(overview.activity.lastRepliedAt)}.`}>
                    {overview.activity.replied.toLocaleString('es-DO')} enviadas
                  </Row>
                  <Row
                    term="Sin respuesta"
                    hint={overview.activity.unanswered > 0 ? 'Revísalos en la bandeja de conversaciones y contesta a mano.' : undefined}
                  >
                    <YesNo
                      ok={overview.activity.unanswered === 0}
                      yes="Ninguno"
                      no={`${overview.activity.unanswered} ${overview.activity.unanswered === 1 ? 'mensaje' : 'mensajes'}`}
                    />
                  </Row>
                  <Row term="Entregas" hint={overview.delivery.sent > 0 ? `${overview.delivery.sent} mensajes enviados desde la bandeja.` : undefined}>
                    {overview.delivery.sent === 0
                      ? 'Sin envíos registrados'
                      : `${pct(overview.delivery.delivered, overview.delivery.sent)} entregados, ${pct(overview.delivery.read, overview.delivery.sent)} leídos`}
                    {overview.delivery.failed > 0 && (
                      <span className="text-red-800">, {overview.delivery.failed} fallidos</span>
                    )}
                  </Row>
                  <Row
                    term="Avisos en cola"
                    hint={overview.queue.uncertain > 0
                      ? 'Algunos salieron hacia Meta sin confirmación. No se reenvían solos para no duplicarlos.'
                      : undefined}
                  >
                    {overview.queue.pending === 0 && overview.queue.uncertain === 0 && overview.queue.failed === 0
                      ? 'Nada pendiente'
                      : [
                          overview.queue.pending > 0 && `${overview.queue.pending} por enviar`,
                          overview.queue.uncertain > 0 && `${overview.queue.uncertain} sin confirmar`,
                          overview.queue.failed > 0 && `${overview.queue.failed} fallidos`,
                        ].filter(Boolean).join(', ')}
                  </Row>
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground py-2">Sin datos.</p>
              )}
            </Section>

            <Section title="Plantillas de mensaje">
              {overview && (
                <>
                  <dl className="divide-y divide-border">
                    <Row term="Aprobadas">{overview.templates.approved}</Row>
                    <Row term="Pendientes de Meta">{overview.templates.pending}</Row>
                    <Row term="Rechazadas">
                      <YesNo ok={overview.templates.rejected === 0} yes="0" no={String(overview.templates.rejected)} />
                    </Row>
                  </dl>
                  <p className="text-xs text-muted-foreground mt-2">
                    Los recordatorios y avisos fuera de una conversación abierta solo pueden salir con una plantilla aprobada.
                  </p>
                </>
              )}
            </Section>

            <Section title="Uso del plan este mes">
              {usage ? (
                <div className="py-2">
                  <p className="text-sm text-charcoal">
                    {usage.messages.toLocaleString('es-DO')}
                    {usage.maxMessages !== null
                      ? ` de ${usage.maxMessages.toLocaleString('es-DO')} mensajes`
                      : ' mensajes, sin límite en tu plan'}
                  </p>
                  {usage.maxMessages !== null && (
                    <div
                      className="mt-2 h-2 rounded-full bg-gray-100 overflow-hidden"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={usage.maxMessages}
                      aria-valuenow={usage.messages}
                      aria-label="Mensajes usados este mes"
                    >
                      <div
                        className={`h-full ${usage.messages / usage.maxMessages > 0.9 ? 'bg-red-600' : usage.messages / usage.maxMessages > 0.7 ? 'bg-amber-500' : 'bg-primary'}`}
                        style={{ width: `${Math.min(100, (usage.messages / usage.maxMessages) * 100)}%` }}
                      />
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground mt-2">Plan {({ SOLO: 'Solo', TEAM: 'Equipo', BUSINESS: 'Negocios' } as Record<string, string>)[usage.plan] ?? usage.plan}.</p>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground py-2">Sin datos.</p>
              )}
            </Section>
          </div>

          {/* Incidentes abiertos */}
          <section aria-labelledby="incidentes">
            <h2 id="incidentes" className="text-base font-semibold text-charcoal mb-2">Incidentes abiertos</h2>
            {incidents.length === 0 ? (
              <p className="text-sm text-muted-foreground">No hay incidentes abiertos.</p>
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
                            <span className="font-normal text-muted-foreground"> ({i.displayPhone})</span>
                          )}
                        </p>
                        {/* La acción, que es para lo que se abre esta pantalla. */}
                        <p className="text-sm text-charcoal mt-1">{i.action}</p>
                        <p className="flex items-center gap-1 text-xs text-muted-foreground mt-2">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          Desde el {formatDate(i.firstSeenAt)}
                          {i.occurrences > 1 && `, visto ${i.occurrences} veces`}
                        </p>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Para soporte. Plegado: a la clínica no le dice nada, a quien la ayuda sí. */}
          {overview?.connection.phoneNumberId && (
            <details className="group bg-white rounded-2xl border border-border px-5 py-3">
              <summary className="flex items-center justify-between cursor-pointer list-none text-sm font-medium text-charcoal focus-visible:outline-2 focus-visible:outline-primary rounded">
                Datos técnicos para soporte
                <ChevronDown className="w-4 h-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <dl className="divide-y divide-border mt-2">
                <Row term="Proveedor">{overview.connection.provider === 'META' ? 'Meta (WhatsApp Cloud API)' : overview.connection.provider}</Row>
                <Row term="ID del número"><code className="font-mono text-xs">{overview.connection.phoneNumberId}</code></Row>
                <Row term="ID de la cuenta"><code className="font-mono text-xs">{overview.connection.accountId ?? '—'}</code></Row>
                {phone && <Row term="Estado en Meta"><code className="font-mono text-xs">{phone.status ?? '—'}</code></Row>}
                {phone && <Row term="Capacidad de envío"><code className="font-mono text-xs">{phone.throughput ?? '—'}</code></Row>}
                {snapshot && (
                  <Row
                    term="Reciben los mensajes"
                    hint={snapshot.webhook.otherApps.length > 0
                      ? 'Otras apps también reciben los mensajes de este número. Si alguna responde, el paciente verá dos respuestas.'
                      : undefined}
                  >
                    {snapshot.webhook.ourAppSubscribed === null
                      ? 'Sin datos'
                      : [snapshot.webhook.ourAppSubscribed ? 'IAEVA' : 'IAEVA no', ...snapshot.webhook.otherApps].join(', ')}
                  </Row>
                )}
              </dl>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
