'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { prospectingAction } from './api';

export default function ClinicActions({ clinicId, canSuppress, canRequeue }: { clinicId: string; canSuppress: boolean; canRequeue: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (action: string, confirmText: string) => {
    if (!window.confirm(confirmText)) return;
    start(async () => {
      setError(null);
      try {
        await prospectingAction({ action, clinicId });
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {canRequeue && (
        <button disabled={pending} onClick={() => run('requeueClinic', 'Volverá a la cola y recibirá el siguiente email de la secuencia. ¿Seguir?')} className="px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:border-gray-400 disabled:opacity-60">
          Volver a la cola
        </button>
      )}
      {canSuppress && (
        <button disabled={pending} onClick={() => run('suppressClinic', 'Se dará de baja su email, el dominio del email y su web. No se puede deshacer desde aquí. ¿Seguir?')} className="px-4 py-2 rounded-xl border border-red-200 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">
          Dar de baja
        </button>
      )}
      {error && <span role="alert" className="text-sm text-red-700">{error}</span>}
    </div>
  );
}
