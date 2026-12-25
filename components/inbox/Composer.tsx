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

import { useState, useCallback, useEffect, useRef } from 'react';
import { Send, Loader2, Lock, StickyNote, AlertTriangle, RotateCcw, Paperclip, Mic, Square, Trash2, FileText, X } from 'lucide-react';
import { ACCEPTED_FILES } from '@/lib/inbox/attachment';
import { prepareFile } from '@/lib/inbox/prepare-file';
import { canRecord, useVoiceRecorder, type Recording } from '@/hooks/inbox/useVoiceRecorder';

export interface ComposerProps {
  /** ¿Se puede escribir texto libre ahora? */
  windowOpen: boolean;
  /** El paciente nunca ha escrito: no hay ventana que haya caducado, no se ha abierto. */
  firstContact?: boolean;
  /** ¿Tiene esta persona la conversación aceptada? */
  canSend: boolean;
  /** Motivo de no poder enviar, por ejemplo que la tiene otra persona. */
  cannotSendReason?: string | null;
  onSend: (body: string, clientMessageId: string, attachment?: Recording) => Promise<{ ok: boolean; detail?: string }>;
  onAddNote: (body: string) => Promise<{ ok: boolean; detail?: string }>;
  /** Plantilla para retomar la conversación pasadas 24 h, si la clínica la tiene. */
  followup?: { status: string; text: string } | null;
  onSendFollowup?: () => Promise<{ ok: boolean; detail?: string }>;
}

type Mode = 'reply' | 'note';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export default function Composer({
  windowOpen, firstContact, canSend, cannotSendReason, onSend, onAddNote, followup, onSendFollowup,
}: ComposerProps) {
  const [sendingFollowup, setSendingFollowup] = useState(false);
  const [mode, setMode] = useState<Mode>('reply');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attachment, setAttachment] = useState<(Recording & { url: string }) | null>(null);
  const [preparing, setPreparing] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  // Id del intento en curso. Se repite si se reenvía lo mismo tras un fallo de red, para que
  // el paciente no lo reciba dos veces, y cambia si cambia el contenido.
  const attempt = useRef<{ body: string; file: File | undefined; id: string } | null>(null);

  const attach = useCallback((r: Recording) => {
    setError(null);
    setAttachment({ ...r, url: URL.createObjectURL(r.file) });
  }, []);
  useEffect(() => () => { if (attachment) URL.revokeObjectURL(attachment.url); }, [attachment]);
  const voice = useVoiceRecorder(attach, setError);
  const recording = voice.seconds !== null;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setPreparing(true);
    const r = await prepareFile(file);
    setPreparing(false);
    if ('error' in r) setError(r.error);
    else attach({ file: r.file, voice: false });
  };

  // La nota siempre está disponible; la respuesta depende de la ventana y de quién
  // tenga la conversación.
  const puedeResponder = windowOpen && canSend;
  const activo = mode === 'note' ? true : puedeResponder;

  const submit = useCallback(async () => {
    const file = mode === 'reply' ? attachment : null;
    // Un audio va sin texto: lo que hubiera escrito se queda en la caja.
    const isAudio = !!file?.file.type.startsWith('audio/');
    const body = isAudio ? '' : draft.trim();
    if ((!body && !file) || sending || recording || preparing) return;
    if (attempt.current?.body !== body || attempt.current?.file !== file?.file) {
      attempt.current = { body, file: file?.file, id: crypto.randomUUID() };
    }

    setSending(true);
    setError(null);

    try {
      const r = mode === 'note'
        ? await onAddNote(body)
        : file
          ? await onSend(body, attempt.current.id, { file: file.file, voice: file.voice })
          : await onSend(body, attempt.current.id);

      if (r.ok) {
        attempt.current = null;
        if (!isAudio) setDraft('');
        if (file) setAttachment(null);
      } else {
        // El borrador se conserva. Ver la nota de cabecera.
        setError(r.detail ?? 'No se pudo enviar.');
      }
    } catch {
      setError('No se pudo enviar. Sigue aquí; inténtalo otra vez.');
    } finally {
      setSending(false);
    }
  }, [draft, sending, mode, attachment, recording, preparing, onSend, onAddNote]);

  const shown = mode === 'reply' ? attachment : null;
  const audio = !!shown?.file.type.startsWith('audio/');
  const tool = 'shrink-0 rounded-xl p-2.5 text-gray-600 hover:bg-gray-100 disabled:opacity-40';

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
          disabled={recording}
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

      {shown && (
        <div className="flex items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 p-2 mb-2">
          {audio
            ? <audio src={shown.url} controls aria-label="Escuchar antes de enviar" className="h-10 min-w-0 flex-1" />
            : (
              <>
                {shown.file.type.startsWith('image/')
                  // eslint-disable-next-line @next/next/no-img-element -- archivo local, aún sin enviar.
                  ? <img src={shown.url} alt="" className="h-12 w-12 rounded-lg object-cover" />
                  : <FileText className="w-6 h-6 shrink-0 text-gray-500" aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate text-sm text-gray-700">{shown.file.name}</span>
              </>
            )}
          <button type="button" onClick={() => setAttachment(null)} disabled={sending} className={tool} aria-label={shown.voice ? 'Descartar grabación' : 'Quitar archivo'}>
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {recording && (
        <div className="flex items-center gap-3">
          <button type="button" onClick={voice.cancel} className={tool} aria-label="Cancelar grabación">
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </button>
          <span className="flex flex-1 items-center gap-2 text-sm text-gray-700">
            <span className="h-2.5 w-2.5 rounded-full bg-red-600 motion-safe:animate-pulse" aria-hidden="true" />
            Grabando <span className="tabular-nums">{clock(voice.seconds ?? 0)}</span>
          </span>
          <button type="button" onClick={voice.stop} className="shrink-0 rounded-xl bg-red-600 p-2.5 text-white hover:bg-red-700" aria-label="Terminar grabación">
            <Square className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {!recording && <div className="flex gap-2 items-end">
        {mode === 'reply' && puedeResponder && !shown && (
          <>
            <input
              ref={picker} type="file" accept={`${ACCEPTED_FILES},image/*`} className="hidden" aria-label="Archivo para el paciente"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void pick(f); }}
            />
            <button type="button" onClick={() => picker.current?.click()} disabled={sending || preparing} className={tool} aria-label="Adjuntar archivo" title="Adjuntar foto o documento">
              {preparing ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Paperclip className="w-4 h-4" aria-hidden="true" />}
            </button>
            {canRecord() && (
              <button type="button" onClick={() => { setError(null); void voice.start(); }} disabled={sending || preparing} className={tool} aria-label="Grabar nota de voz" title="Grabar nota de voz">
                <Mic className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </>
        )}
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
          disabled={!activo || sending || audio}
          rows={2}
          maxLength={shown ? 1024 : 4096}
          placeholder={
            mode === 'note'
              ? 'Nota para el equipo. El paciente no la ve.'
              : audio
                ? 'El audio se envía sin texto'
              : shown
                ? 'Añade un texto (opcional)'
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
          disabled={!activo || sending || preparing || (!shown && !draft.trim())}
          className={`shrink-0 rounded-xl p-2.5 text-white disabled:opacity-40 ${
            mode === 'note' ? 'bg-amber-500 hover:bg-amber-600' : 'bg-emerald-600 hover:bg-emerald-700'
          }`}
          aria-label={mode === 'note' ? 'Guardar nota' : 'Enviar mensaje'}
        >
          {sending
            ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            : <Send className="w-4 h-4" aria-hidden="true" />}
        </button>
      </div>}
    </div>
  );
}
