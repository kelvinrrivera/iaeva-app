'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { prospectingAction } from './api';

const KINDS = [
  { kind: 'EMAIL_DOMAIN', label: 'Dominio de email' },
  { kind: 'WEB_DOMAIN', label: 'Dominio web' },
  { kind: 'EMAIL', label: 'Email' },
] as const;

export function AddSuppression() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [kind, setKind] = useState<(typeof KINDS)[number]['kind']>('EMAIL_DOMAIN');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          try {
            await prospectingAction({ action: 'addSuppression', kind, value });
            setValue('');
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
          }
        });
      }}
    >
      <label className="text-xs font-semibold text-gray-500">
        Tipo
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="mt-1 block border border-gray-200 rounded-lg px-3 py-2 text-sm text-charcoal">
          {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
        </select>
      </label>
      <label className="text-xs font-semibold text-gray-500 flex-1 min-w-[220px]">
        Valor
        <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="clinica.mx o info@clinica.mx" className="mt-1 block w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-charcoal" />
      </label>
      <button disabled={pending || !value.trim()} className="px-4 py-2 rounded-xl bg-charcoal text-white text-sm font-bold disabled:opacity-40">
        Añadir baja
      </button>
      {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
    </form>
  );
}

export function RemoveSuppression({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      disabled={pending}
      onClick={() => {
        if (!window.confirm('¿Quitar esta baja manual?')) return;
        start(async () => {
          try {
            await prospectingAction({ action: 'removeSuppression', id });
            router.refresh();
          } catch (e) {
            window.alert(e instanceof Error ? e.message : String(e));
          }
        });
      }}
      className="text-xs font-semibold text-gray-500 hover:text-red-700 disabled:opacity-50"
    >
      Quitar
    </button>
  );
}
