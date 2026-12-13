/**
 * Quién atiende la conversación y los botones para cambiarlo (T48).
 *
 * Tres estados, como en una bandeja compartida:
 *  - **La IA atiende** (o espera a una persona): «Atender yo». Responder también la acepta.
 *  - **La atiendo yo**: «Transferir» y «Devolver a la IA».
 *  - **La atiende otra persona**: se dice quién. Un responsable puede quitársela.
 *
 * Mientras una persona la atiende, la IA no contesta: nunca hablan los dos a la vez.
 */

'use client';

import { useState } from 'react';
import { Bot, UserCheck, ArrowRightLeft, Loader2, Clock } from 'lucide-react';

export interface HandoffState {
  controlMode: string;
  assigneeId: string | null;
  assigneeName: string | null;
  canReassign: boolean;
  team: Array<{ id: string; name: string }>;
}

type Action = { action: 'accept' } | { action: 'return_to_bot' } | { action: 'transfer'; toUserId: string };

export default function HandoffBar({
  state, me, onAction,
}: {
  state: HandoffState;
  me: string | null;
  onAction: (a: Action) => Promise<{ ok: boolean; detail?: string }>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);

  const run = async (a: Action) => {
    setBusy(true);
    setError(null);
    const r = await onAction(a);
    if (!r.ok) setError(r.detail ?? 'No se pudo cambiar.');
    setBusy(false);
    setTransferOpen(false);
  };

  const mine = !!me && state.assigneeId === me;
  const other = !!state.assigneeId && !mine;
  const waiting = !state.assigneeId && state.controlMode === 'BOT_PAUSED';
  const destinos = state.team.filter((t) => t.id !== state.assigneeId);

  const btn = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-50';

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* Estado */}
      {!state.assigneeId && !waiting && (
        <span className="inline-flex items-center gap-1 text-xs text-violet-700">
          <Bot className="w-3.5 h-3.5" aria-hidden="true" /> Atiende la IA
        </span>
      )}
      {waiting && (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
          <Clock className="w-3.5 h-3.5" aria-hidden="true" /> Espera a una persona
        </span>
      )}
      {mine && (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
          <UserCheck className="w-3.5 h-3.5" aria-hidden="true" /> La atiendes tú · la IA no contesta
        </span>
      )}
      {other && (
        <span className="inline-flex items-center gap-1 text-xs text-gray-700">
          <UserCheck className="w-3.5 h-3.5" aria-hidden="true" /> La atiende {state.assigneeName ?? 'otra persona'}
        </span>
      )}

      {busy && <Loader2 className="w-3.5 h-3.5 animate-spin text-gray-400" aria-label="Guardando" />}

      {/* Acciones */}
      {!state.assigneeId && (
        <button type="button" disabled={busy} onClick={() => run({ action: 'accept' })}
          className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`}>
          <UserCheck className="w-3.5 h-3.5" aria-hidden="true" /> Atender yo
        </button>
      )}

      {(mine || (other && state.canReassign)) && destinos.length > 0 && (
        <div className="relative">
          <button type="button" disabled={busy} onClick={() => setTransferOpen((v) => !v)}
            aria-expanded={transferOpen}
            className={`${btn} border border-gray-200 text-gray-700 hover:bg-gray-50`}>
            <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" /> {other ? 'Reasignar' : 'Transferir'}
          </button>
          {transferOpen && (
            <ul className="absolute right-0 z-20 mt-1 w-52 rounded-lg border border-gray-200 bg-white py-1 shadow-lg" role="menu">
              {destinos.map((t) => (
                <li key={t.id}>
                  <button type="button" role="menuitem" onClick={() => run({ action: 'transfer', toUserId: t.id })}
                    className="w-full px-3 py-1.5 text-left text-sm text-gray-800 hover:bg-gray-50">
                    {t.id === me ? `${t.name} (yo)` : t.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {(mine || (other && state.canReassign) || waiting) && (
        <button type="button" disabled={busy} onClick={() => run({ action: 'return_to_bot' })}
          className={`${btn} border border-violet-200 text-violet-700 hover:bg-violet-50`}>
          <Bot className="w-3.5 h-3.5" aria-hidden="true" /> Devolver a la IA
        </button>
      )}

      {error && <span className="w-full text-xs text-red-700">{error}</span>}
    </div>
  );
}
