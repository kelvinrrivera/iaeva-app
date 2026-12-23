/**
 * Respuesta preparada por el asistente, a la espera de que alguien la envíe.
 *
 * Enseña las dos cosas que se aprueban: el texto que recibirá el paciente y los cambios de
 * agenda.
 */

'use client';

import { useState } from 'react';
import { Bot, CalendarCheck, Loader2, Pencil, Send, AlertTriangle } from 'lucide-react';
import type { DraftView } from '@/lib/inbox/types';

interface Props {
  draft: DraftView;
  /** `false` si la atiende otra persona o pasaron 24 h. */
  canSend: boolean;
  onDecide: (action: 'approve' | 'discard', body?: string) => Promise<{ ok: boolean; detail?: string }>;
}

export default function DraftCard({ draft, canSend, onDecide }: Props) {
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState<'approve' | 'discard' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const editing = text !== null;

  const decide = async (action: 'approve' | 'discard') => {
    setBusy(action);
    setError(null);
    try {
      const r = await onDecide(action, action === 'approve' && editing ? text : undefined);
      if (!r.ok) setError(r.detail ?? 'No se pudo completar. Inténtalo otra vez.');
    } catch {
      setError('Sin conexión. Inténtalo otra vez.');
    } finally {
      setBusy(null);
    }
  };

  const warning = error
    ?? (draft.uncertain ? 'El envío se interrumpió y no sabemos si el paciente lo recibió. Compruébalo en WhatsApp antes de repetirlo.' : null)
    ?? draft.failureReason;

  return (
    <section aria-label="Respuesta por aprobar" className="border-t border-violet-200 bg-violet-50 px-4 py-3 space-y-2.5">
      <p className="flex flex-wrap items-center gap-x-2 text-sm font-semibold text-violet-900">
        <Bot className="w-4 h-4" aria-hidden="true" />
        Respuesta por aprobar
        <span className="font-normal text-violet-700">El paciente aún no la ha recibido.</span>
      </p>

      {editing ? (
        <textarea
          aria-label="Texto de la respuesta"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={draft.maxLength}
          rows={5}
          autoFocus
          className="w-full resize-y rounded-xl border border-violet-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-violet-500"
        />
      ) : (
        <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-white border border-violet-200 px-3 py-2 text-sm text-gray-900">
          {draft.body}
        </p>
      )}

      {draft.options.length > 0 && (
        <p className="text-xs text-gray-600">Opciones que verá: {draft.options.join(', ')}</p>
      )}

      {draft.actions.length > 0 && (
        <div className="text-sm text-gray-900">
          <p className="font-medium">Al enviarla también se hará esto:</p>
          <ul className="mt-1 space-y-1">
            {draft.actions.map((a) => (
              <li key={a} className="flex items-start gap-2">
                <CalendarCheck className="w-4 h-4 mt-0.5 shrink-0 text-emerald-700" aria-hidden="true" />
                {a}
              </li>
            ))}
          </ul>
        </div>
      )}

      {draft.dropped.length > 0 && (
        <p className="flex items-start gap-2 text-xs text-amber-900 bg-amber-100 rounded-lg px-3 py-2">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>
            El paciente volvió a escribir y esta respuesta ya no incluye: {draft.dropped.join('; ')}. Comprueba si sigue haciendo falta.
          </span>
        </p>
      )}

      {warning && (
        <p role="alert" className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{warning}</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => decide('approve')}
          disabled={!canSend || busy !== null || (editing && !text.trim())}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {busy === 'approve'
            ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            : <Send className="w-4 h-4" aria-hidden="true" />}
          Enviar respuesta
        </button>
        <button
          type="button"
          onClick={() => setText(editing ? null : draft.body)}
          disabled={busy !== null}
          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
        >
          <Pencil className="w-4 h-4" aria-hidden="true" />
          {editing ? 'Dejar el original' : 'Corregir'}
        </button>
        <button
          type="button"
          onClick={() => decide('discard')}
          disabled={!canSend || busy !== null}
          className="rounded-lg px-3 py-2 text-sm font-medium text-gray-700 hover:bg-white disabled:opacity-50"
        >
          Descartar
        </button>
      </div>
    </section>
  );
}
