"use client";

/**
 * País y zona horaria de la clínica activa, para placeholders de teléfono y selectores.
 * Mientras carga devuelve los de República Dominicana, igual que `useShopCurrency`.
 */
import { useEffect, useState } from 'react';

export function useShopCountry(): { country: string; timezone: string } {
  const [value, setValue] = useState({ country: 'DO', timezone: 'America/Santo_Domingo' });

  useEffect(() => {
    let cancelled = false;
    fetch('/api/shop')
      .then((r) => (r.ok ? r.json() : null))
      .then((shop) => {
        if (cancelled || !shop) return;
        setValue({
          country: typeof shop.country === 'string' ? shop.country : 'DO',
          timezone: typeof shop.timezone === 'string' ? shop.timezone : 'America/Santo_Domingo',
        });
      })
      .catch(() => { /* se queda el valor por defecto */ });
    return () => { cancelled = true; };
  }, []);

  return value;
}
