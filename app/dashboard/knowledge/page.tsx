/**
 * Propuestas de conocimiento (T40).
 *
 * La cola de lo que el asistente no supo responder. Cada fila es una laguna que el equipo
 * puede cerrar escribiendo una respuesta.
 *
 * ## Lo que esta pantalla impone
 *
 * **Sin fuente no se publica.** El campo es obligatorio en el formulario y la base lo
 * vuelve a exigir, porque una respuesta sin origen no se puede auditar ni corregir: nadie
 * sabe de dónde salió el precio que el asistente le dijo a un paciente.
 *
 * **Publicar lo hace una persona.** No hay publicación automática ni sugerencias del
 * modelo aceptadas en bloque. Publicar cambia lo que el asistente responde a todos los
 * pacientes de la clínica, y eso no es un botón de conveniencia.
 */

'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  BookOpen, Loader2, AlertTriangle, Check, Undo2, Send, X, Clock, Plus,
} from 'lucide-react';

interface Proposal {
  id: string;
  topic: string;
  locale: string;
  status: string;
  occurrences: number;
  hasSource: boolean;
  sourceExpired: boolean;
}

const STATUS_LABEL: Record<string, string> = {
  pending: 'Sin responder',
  drafted: 'Borrador listo',
  approved: 'Aprobada',
  rejected: 'Descartada',
  published: 'Publicada',
};

export default function KnowledgePage() {
  // Dos cosas distintas que conviene no mezclar: el catálogo es lo que el asistente YA
  // responde; las propuestas son lo que NO supo responder.
  const [tab, setTab] = useState<'faqs' | 'proposals'>('faqs');

  return (
    <div className="p-6 max-w-5xl">
      <header className="flex items-center gap-2 mb-1">
        <BookOpen className="w-5 h-5 text-primary" aria-hidden="true" />
        <h1 className="text-xl font-bold text-charcoal">Conocimiento</h1>
      </header>
      <p className="text-sm text-muted-foreground mb-5">
        Lo que el asistente responde a tus pacientes.
      </p>

      <div className="flex gap-1 mb-6" role="tablist" aria-label="Secciones">
        <button
          role="tab"
          aria-selected={tab === 'faqs'}
          onClick={() => setTab('faqs')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
            tab === 'faqs' ? 'bg-primary text-white' : 'text-gray-600 hover:bg-gray-100'
          }`}
        >
          Respuestas
        </button>
        <button
          role="tab"
          aria-selected={tab === 'proposals'}
          onClick={() => setTab('proposals')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
            tab === 'proposals' ? 'bg-primary text-white' : 'text-gray-600 hover:bg-gray-100'
          }`}
        >
          Sin responder
        </button>
      </div>

      {tab === 'faqs' ? <FaqCatalog /> : <ProposalQueue />}
    </div>
  );
}

function ProposalQueue() {
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [canPublish, setCanPublish] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Proposal | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch('/api/knowledge/proposals');
      if (r.ok) {
        const d = await r.json();
        setProposals(d.proposals ?? []);
        setCanPublish(!!d.canPublish);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const act = useCallback(async (
    action: string, proposalId: string, extra: Record<string, unknown> = {},
  ) => {
    setError(null);
    const r = await fetch('/api/knowledge/proposals', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, proposalId, ...extra }),
    });

    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      // El detalle del servidor explica *por qué*, no solo que falló.
      setError(e?.detail ?? 'No se pudo completar la acción.');
      return false;
    }

    await load();
    return true;
  }, [load]);

  return (
    <div>
      <p className="text-sm text-muted-foreground mb-4">
        Preguntas que el asistente no supo responder. Lo que publiques aquí lo usará con
        todos tus pacientes.
      </p>

      {error && (
        <p className="flex items-start gap-2 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          {error}
        </p>
      )}

      {loading && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          Cargando…
        </p>
      )}

      {!loading && proposals.length === 0 && (
        <div className="text-center py-16 bg-white rounded-2xl border-2 border-dashed border-gray-200">
          <BookOpen className="w-8 h-8 text-gray-200 mx-auto mb-3" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">
            No hay preguntas pendientes. El asistente está respondiendo todo lo que le
            preguntan.
          </p>
        </div>
      )}

      <ul className="space-y-3">
        {proposals.map((p) => (
          <li key={p.id} className="bg-white rounded-2xl border border-gray-200 p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="font-medium text-charcoal">{p.topic}</p>
                <p className="flex items-center gap-3 text-xs text-muted-foreground mt-1">
                  <span className="flex items-center gap-1">
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    {p.occurrences === 1
                      ? 'Preguntado 1 vez'
                      : `Preguntado ${p.occurrences} veces`}
                  </span>
                  <span>{STATUS_LABEL[p.status] ?? p.status}</span>
                </p>

                {/* Qué le falta a esta propuesta, dicho en concreto. */}
                {!p.hasSource && (
                  <p className="text-xs text-amber-700 mt-1">
                    Falta escribir la respuesta y de dónde sale.
                  </p>
                )}
                {p.sourceExpired && (
                  <p className="text-xs text-amber-700 mt-1">
                    La fuente caducó: revísala antes de publicar.
                  </p>
                )}
              </div>

              <div className="flex gap-2 shrink-0">
                <button
                  onClick={() => setEditing(p)}
                  className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50"
                >
                  {p.hasSource ? 'Editar' : 'Responder'}
                </button>

                {p.status === 'published' ? (
                  <button
                    onClick={() => act('rollback', p.id)}
                    disabled={!canPublish}
                    title={canPublish ? undefined : 'Requiere permiso de administración'}
                    className="flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50 disabled:opacity-40"
                  >
                    <Undo2 className="w-3 h-3" aria-hidden="true" />
                    Retirar
                  </button>
                ) : (
                  <button
                    onClick={() => act('publish', p.id)}
                    disabled={!canPublish || !p.hasSource}
                    title={
                      !canPublish
                        ? 'Requiere permiso de administración'
                        : !p.hasSource
                          ? 'Escribe primero la respuesta y su fuente'
                          : undefined
                    }
                    className="flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-lg bg-primary text-white hover:bg-primary-dark disabled:opacity-40"
                  >
                    <Send className="w-3 h-3" aria-hidden="true" />
                    Publicar
                  </button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>

      {editing && (
        <DraftDialog
          proposal={editing}
          onClose={() => setEditing(null)}
          onSave={async (answer, source, expiresAt) => {
            const ok = await act('draft', editing.id, {
              answer, source, sourceExpiresAt: expiresAt || undefined,
            });
            if (ok) setEditing(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * Formulario de respuesta.
 *
 * La fuente es obligatoria en el propio formulario, no solo en el servidor: pedirla aquí
 * hace que quien escribe piense de dónde sale el dato, en vez de descubrirlo cuando le
 * rebota el guardado.
 */
function DraftDialog({
  proposal, onClose, onSave,
}: {
  proposal: Proposal;
  onClose: () => void;
  onSave: (answer: string, source: string, expiresAt: string) => Promise<void>;
}) {
  const [answer, setAnswer] = useState('');
  const [source, setSource] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [saving, setSaving] = useState(false);

  const puedeGuardar = answer.trim().length > 0 && source.trim().length > 0;

  return (
    <div className="fixed inset-0 bg-black/30 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-2xl p-6 w-full max-w-lg" role="dialog" aria-modal="true">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h2 className="font-bold text-charcoal">Responder</h2>
            <p className="text-sm text-muted-foreground mt-0.5">{proposal.topic}</p>
          </div>
          <button onClick={onClose} aria-label="Cerrar" className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <label className="block text-xs font-semibold text-charcoal mb-1" htmlFor="answer">
          Respuesta
        </label>
        <textarea
          id="answer"
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          rows={4}
          placeholder="Lo que el asistente debe responder, tal cual."
          className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-primary"
        />

        <label className="block text-xs font-semibold text-charcoal mb-1" htmlFor="source">
          ¿De dónde sale? <span className="text-red-600">*</span>
        </label>
        <input
          id="source"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder="Ej: tarifa oficial de enero, web de la clínica, acuerdo con la ARS"
          className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
        />
        <p className="text-xs text-muted-foreground mt-1 mb-4">
          Obligatorio. Si dentro de seis meses alguien pregunta por qué el asistente dijo
          esto, esta línea es la respuesta.
        </p>

        <label className="block text-xs font-semibold text-charcoal mb-1" htmlFor="expires">
          ¿Caduca? <span className="font-normal text-muted-foreground">(opcional)</span>
        </label>
        <input
          id="expires"
          type="date"
          value={expiresAt}
          onChange={(e) => setExpiresAt(e.target.value)}
          className="rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
        />
        <p className="text-xs text-muted-foreground mt-1 mb-5">
          Para precios y promociones. Pasada esa fecha no se publica sin revisarla.
        </p>

        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            className="text-sm font-medium px-4 py-2 rounded-xl border border-gray-200 hover:bg-gray-50"
          >
            Cancelar
          </button>
          <button
            onClick={async () => {
              setSaving(true);
              try {
                await onSave(answer, source, expiresAt);
              } finally {
                setSaving(false);
              }
            }}
            disabled={!puedeGuardar || saving}
            className="flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-xl bg-primary text-white hover:bg-primary-dark disabled:opacity-40"
          >
            {saving
              ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              : <Check className="w-4 h-4" aria-hidden="true" />}
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Catálogo de preguntas frecuentes (T23)
// ─────────────────────────────────────────────────────────────────────────────

interface Faq {
  id: string;
  question: string;
  answer: string;
  status: string;
  clinicalReviewRequired: boolean;
  expiresAt: string | null;
  revision: number;
  approvedAt: string | null;
}

/**
 * Editor de FAQ.
 *
 * **Editar retira la aprobación**, y la pantalla lo avisa antes de guardar. Aprobar un
 * texto y cambiarlo después dejaría el sello sobre un contenido que nadie revisó — que es
 * exactamente la vía por la que un cambio inocente acaba llegando a un paciente.
 */
function FaqCatalog() {
  const [faqs, setFaqs] = useState<Faq[]>([]);
  const [canApprove, setCanApprove] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Faq | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch('/api/knowledge/faqs');
      if (r.ok) {
        const d = await r.json();
        setFaqs(d.faqs ?? []);
        setCanApprove(!!d.canApprove);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const act = useCallback(async (payload: Record<string, unknown>) => {
    setError(null);
    const r = await fetch('/api/knowledge/faqs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      setError(e?.detail ?? 'No se pudo completar la acción.');
      return false;
    }
    await load();
    return true;
  }, [load]);

  return (
    <div>
      <div className="flex items-center justify-between gap-4 mb-4">
        <p className="text-sm text-muted-foreground">
          Lo que el asistente responde. Solo se usa lo aprobado.
        </p>
        <button
          onClick={() => setEditing('new')}
          className="flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-primary text-white hover:bg-primary-dark"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Nueva
        </button>
      </div>

      {error && (
        <p className="flex items-start gap-2 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          {error}
        </p>
      )}

      {loading && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          Cargando…
        </p>
      )}

      {!loading && faqs.length === 0 && (
        <div className="text-center py-16 bg-white rounded-2xl border-2 border-dashed border-gray-200">
          <p className="text-sm text-muted-foreground">
            Todavía no hay respuestas. Añade las que más te preguntan.
          </p>
        </div>
      )}

      <ul className="space-y-3">
        {faqs.map((f) => (
          <li key={f.id} className="bg-white rounded-2xl border border-gray-200 p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="font-medium text-charcoal">{f.question}</p>
                <p className="text-sm text-muted-foreground mt-1 whitespace-pre-wrap">
                  {f.answer}
                </p>

                <p className="flex flex-wrap items-center gap-3 text-xs mt-2">
                  <span
                    className={
                      f.status === 'approved' ? 'text-emerald-700' : 'text-amber-700'
                    }
                  >
                    {f.status === 'approved' ? 'Aprobada · la usa el asistente' : 'Borrador · no se usa'}
                  </span>
                  {f.clinicalReviewRequired && (
                    <span className="text-sky-700">Requiere revisión clínica</span>
                  )}
                  {f.expiresAt && (
                    <span className="text-muted-foreground">
                      Caduca el {new Date(f.expiresAt).toLocaleDateString('es-DO')}
                    </span>
                  )}
                </p>
              </div>

              <div className="flex gap-2 shrink-0">
                <button
                  onClick={() => setEditing(f)}
                  className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50"
                >
                  Editar
                </button>
                {f.status !== 'approved' && (
                  <button
                    onClick={() => act({ action: 'approve', faqId: f.id })}
                    disabled={!canApprove}
                    title={canApprove ? undefined : 'Requiere permiso de administración'}
                    className="flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-lg bg-primary text-white hover:bg-primary-dark disabled:opacity-40"
                  >
                    <Check className="w-3 h-3" aria-hidden="true" />
                    Aprobar
                  </button>
                )}
                <button
                  onClick={() => {
                    if (!confirm('¿Retirar esta respuesta? El asistente dejará de usarla.')) return;
                    act({ action: 'archive', faqId: f.id });
                  }}
                  disabled={!canApprove}
                  title={canApprove ? undefined : 'Requiere permiso de administración'}
                  className="text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50 disabled:opacity-40"
                >
                  Retirar
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      {editing && (
        <FaqDialog
          faq={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            const ok = await act(
              editing === 'new'
                ? { action: 'create', ...input }
                : { action: 'update', faqId: editing.id, ...input },
            );
            if (ok) setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function FaqDialog({
  faq, onClose, onSave,
}: {
  faq: Faq | null;
  onClose: () => void;
  onSave: (input: Record<string, unknown>) => Promise<void>;
}) {
  const [question, setQuestion] = useState(faq?.question ?? '');
  const [answer, setAnswer] = useState(faq?.answer ?? '');
  const [clinical, setClinical] = useState(faq?.clinicalReviewRequired ?? false);
  const [expiresAt, setExpiresAt] = useState(faq?.expiresAt?.slice(0, 10) ?? '');
  const [saving, setSaving] = useState(false);

  const puedeGuardar = question.trim().length > 0 && answer.trim().length > 0;

  return (
    <div className="fixed inset-0 bg-black/30 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-2xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto" role="dialog" aria-modal="true">
        <div className="flex items-start justify-between gap-4 mb-4">
          <h2 className="font-bold text-charcoal">
            {faq ? 'Editar respuesta' : 'Nueva respuesta'}
          </h2>
          <button onClick={onClose} aria-label="Cerrar" className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Editar retira la aprobación, y se avisa antes, no después. */}
        {faq?.status === 'approved' && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 mb-4">
            Está aprobada. Si la cambias volverá a borrador y habrá que aprobarla otra vez:
            el sello no puede quedar sobre un texto que nadie revisó.
          </p>
        )}

        <label className="block text-xs font-semibold text-charcoal mb-1" htmlFor="faq-q">
          Pregunta
        </label>
        <input
          id="faq-q"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="¿Aceptan seguro médico?"
          className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-primary"
        />

        <label className="block text-xs font-semibold text-charcoal mb-1" htmlFor="faq-a">
          Respuesta
        </label>
        <textarea
          id="faq-a"
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          rows={4}
          placeholder="Lo que el asistente debe responder, tal cual."
          className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-primary"
        />

        <label className="flex items-start gap-2 mb-4 cursor-pointer">
          <input
            type="checkbox"
            checked={clinical}
            onChange={(e) => setClinical(e.target.checked)}
            className="mt-0.5"
          />
          <span className="text-sm text-charcoal">
            Roza lo asistencial
            <span className="block text-xs text-muted-foreground">
              Márcalo si habla de síntomas, tratamientos o cuidados. Aprobarla exigirá
              revisión de un profesional.
            </span>
          </span>
        </label>

        <label className="block text-xs font-semibold text-charcoal mb-1" htmlFor="faq-exp">
          ¿Caduca? <span className="font-normal text-muted-foreground">(opcional)</span>
        </label>
        <input
          id="faq-exp"
          type="date"
          value={expiresAt}
          onChange={(e) => setExpiresAt(e.target.value)}
          className="rounded-xl border border-gray-300 px-3 py-2 text-sm mb-5 focus:outline-none focus:ring-2 focus:ring-primary"
        />

        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            className="text-sm font-medium px-4 py-2 rounded-xl border border-gray-200 hover:bg-gray-50"
          >
            Cancelar
          </button>
          <button
            onClick={async () => {
              setSaving(true);
              try {
                await onSave({
                  question, answer,
                  clinicalReviewRequired: clinical,
                  expiresAt: expiresAt || undefined,
                });
              } finally {
                setSaving(false);
              }
            }}
            disabled={!puedeGuardar || saving}
            className="flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-xl bg-primary text-white hover:bg-primary-dark disabled:opacity-40"
          >
            {saving
              ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              : <Check className="w-4 h-4" aria-hidden="true" />}
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}
