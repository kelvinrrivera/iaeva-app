/**
 * Compositor de respuesta (T47/T48).
 *
 * ## El borrador no se pierde
 *
 * Si el envío falla, el texto se queda en la caja. Vaciarla al enviar y perder el mensaje
 * porque el canal estaba caído obliga a reescribirlo, y nadie reescribe igual.
 *
 * El borrador vive **en memoria**, no en `localStorage`. El plan lo pide así: un borrador
 * sobre un paciente puede contener datos de salud, y `localStorage` persiste en el
 * navegador de un puesto compartido hasta que alguien lo limpie.
 *
 * ## Ventana cerrada
 *
 * Fuera de las 24 h no hay caja de texto libre, ni para el equipo. No es una limitación
 * del producto: Meta no lo permite, y saltárselo es lo que hace que un número acabe
 * restringido. En ese caso se ofrece la nota interna, que sí está disponible siempre.
 */

'use client';

import { useState, useCallback } from 'react';
import { Send, Loader2, Lock, StickyNote, AlertTriangle, RotateCcw } from 'lucide-react';

export interface ComposerProps {
  /** ¿Se puede escribir texto libre ahora? */
  windowOpen: boolean;
  /** El paciente nunca ha escrito: no hay ventana que haya caducado, no se ha abierto. */
  firstContact?: boolean;
  /** ¿Tiene esta persona la conversación aceptada? */
  canSend: boolean;
  /** Motivo de no poder enviar, por ejemplo que la tiene otra persona. */
  cannotSendReason?: string | null;
  onSend: (body: string, clientMessageId: string) => Promise<{ ok: boolean; detail?: string }>;
  onAddNote: (body: string) => Promise<{ ok: boolean; detail?: string }>;
  /** Plantilla para retomar la conversación pasadas 24 h, si la clínica la tiene. */
  followup?: { status: string; text: string } | null;
  onSendFollowup?: () => Promise<{ ok: boolean; detail?: string }>;
}

type Mode = 'reply' | 'note';

export default function Composer({
  windowOpen, firstContact, canSend, cannotSendReason, onSend, onAddNote, followup, onSendFollowup,
}: ComposerProps) {
  const [sendingFollowup, setSendingFollowup] = useState(false);
  const [mode, setMode] = useState<Mode>('reply');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // La nota siempre está disponible; la respuesta depende de la ventana y de quién
  // tenga la conversación.
  const puedeResponder = windowOpen && canSend;
  const activo = mode === 'note' ? true : puedeResponder;

  const submit = useCallback(async () => {
    const body = draft.trim();
    if (!body || sending) return;

    setSending(true);
    setError(null);

    try {
      const r = mode === 'note'
        ? await onAddNote(body)
        // Id estable por intento: un reintento del mismo texto no duplica el mensaje.
        : await onSend(body, crypto.randomUUID());

      if (r.ok) {
        setDraft('');
      } else {
        // El borrador se conserva. Ver la nota de cabecera.
        setError(r.detail ?? 'No se pudo enviar.');
      }
    } catch {
      setError('No se pudo enviar. El texto sigue aquí; inténtalo otra vez.');
    } finally {
      setSending(false);
    }
  }, [draft, sending, mode, onSend, onAddNote]);

  return (
    <div className="border-t border-gray-200 bg-white p-3">
      <div className="flex gap-1 mb-2" role="tablist" aria-label="Tipo de mensaje">
        <button
          role="tab"
          aria-selected={mode === 'reply'}
          onClick={() => setMode('reply')}
          className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium ${
            mode === 'reply' ? 'bg-emerald-600 text-white' : 'text-gray-600 hover:bg-gray-100'
          }`}
        >
          <Send className="w-3.5 h-3.5" aria-hidden="true" />
          Responder
        </button>
        <button
          role="tab"
          aria-selected={mode === 'note'}
          onClick={() => setMode('note')}
          className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium ${
            mode === 'note' ? 'bg-amber-500 text-white' : 'text-gray-600 hover:bg-gray-100'
          }`}
        >
          <StickyNote className="w-3.5 h-3.5" aria-hidden="true" />
          Nota interna
        </button>
      </div>

      {mode === 'reply' && !windowOpen && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-2 space-y-2">
          <p className="flex items-start gap-2">
            <Lock className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
            <span>
              {firstContact
                ? 'Este paciente todavía no ha escrito a la clínica, así que Meta no permite empezar con texto libre.'
                : 'Han pasado más de 24 h desde el último mensaje del paciente, así que Meta no permite texto libre.'}
              {followup?.status === 'APPROVED' && canSend
                ? ` Puedes enviarle este mensaje aprobado para ${firstContact ? 'iniciar' : 'retomar'} la conversación; cuando responda, podrás escribirle con normalidad.`
                : ' Puedes escribir una nota interna.'}
            </span>
          </p>
          {followup?.status === 'APPROVED' && canSend && onSendFollowup && (
            <div className="rounded-lg border border-amber-200 bg-white p-2.5">
              <p className="text-gray-700 italic">«{followup.text}»</p>
              <button
                type="button"
                disabled={sendingFollowup}
                onClick={async () => {
                  setSendingFollowup(true);
                  setError(null);
                  const r = await onSendFollowup();
                  if (!r.ok) setError(r.detail ?? 'No se pudo enviar.');
                  setSendingFollowup(false);
                }}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {sendingFollowup
                  ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  : <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
                Enviar para {firstContact ? 'iniciar' : 'retomar'} la conversación
              </button>
            </div>
          )}
          {followup && followup.status !== 'APPROVED' && (
            <p className="text-amber-700">
              El mensaje para {firstContact ? 'iniciar' : 'retomar'} conversaciones está {followup.status === 'REJECTED' ? 'rechazado' : 'pendiente de aprobación'} por Meta.
            </p>
          )}
        </div>
      )}

      {mode === 'reply' && windowOpen && !canSend && (
        <p className="flex items-start gap-2 text-xs text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 mb-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
          <span>{cannotSendReason ?? 'No puedes responder en esta conversación.'}</span>
        </p>
      )}

      {error && (
        <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-2">
          {error}
        </p>
      )}

      <div className="flex gap-2 items-end">
        <label className="sr-only" htmlFor="composer-input">
          {mode === 'note' ? 'Nota interna' : 'Mensaje al paciente'}
        </label>
        <textarea
          id="composer-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Enter envía, Shift+Enter salta línea: lo que espera quien escribe rápido.
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          disabled={!activo || sending}
          rows={2}
          maxLength={4096}
          placeholder={
            mode === 'note'
              ? 'Nota para el equipo. El paciente no la ve.'
              : activo
                ? 'Escribe tu respuesta…'
                : 'No disponible ahora'
          }
          className={`flex-1 resize-none rounded-xl border px-3 py-2 text-sm focus:outline-none focus:ring-2 disabled:bg-gray-50 disabled:text-gray-400 ${
            mode === 'note'
              ? 'border-amber-300 focus:ring-amber-400 bg-amber-50/50'
              : 'border-gray-300 focus:ring-emerald-500'
          }`}
        />
        <button
          onClick={submit}
          disabled={!activo || sending || !draft.trim()}
          className={`shrink-0 rounded-xl p-2.5 text-white disabled:opacity-40 ${
            mode === 'note' ? 'bg-amber-500 hover:bg-amber-600' : 'bg-emerald-600 hover:bg-emerald-700'
          }`}
          aria-label={mode === 'note' ? 'Guardar nota' : 'Enviar mensaje'}
        >
          {sending
            ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            : <Send className="w-4 h-4" aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}
