'use client';

import { useState } from 'react';
import { setActiveShopId } from '@/lib/tenancy/active-shop';

type Option = { shopId: string; name: string; role: string };

export default function ShopPicker({ options }: { options: Option[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(shopId: string) {
    setBusy(shopId);
    setError(null);
    try {
      const res = await fetch('/api/auth/active-shop', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ shopId }),
      });
      if (!res.ok) throw new Error();
      setActiveShopId(shopId);
      window.location.assign('/dashboard');
    } catch {
      setError('No se pudo abrir esa clínica. Vuelve a intentarlo.');
      setBusy(null);
    }
  }

  return (
    <div className="mt-6 space-y-2">
      {options.map((o) => (
        <button
          key={o.shopId}
          type="button"
          onClick={() => choose(o.shopId)}
          disabled={busy !== null}
          className="w-full text-left px-4 py-3 rounded-xl border border-gray-200 hover:border-primary hover:bg-primary/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
        >
          <span className="block font-semibold text-charcoal">{o.name}</span>
          <span className="block text-xs text-gray-500">{busy === o.shopId ? 'Abriendo…' : o.role}</span>
        </button>
      ))}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
