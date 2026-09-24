"use client";

/**
 * Moneda de la clínica activa (T24).
 *
 * Sustituye al `const CURRENCY = "DOP"` que quedó cableado en siete pantallas durante la
 * migración a unidades menores (DEF-002). Aquello era deuda declarada, no un descuido: hacía
 * falta una constante para poder formatear, y la moneda real vive en `Shop.currency`.
 *
 * ## Por qué importa más de lo que parece
 *
 * El exponente depende de la moneda. El peso chileno y el guaraní **no tienen fracción**:
 * un precio de 15.000 CLP se guarda como `15000`, no como `1500000`. Con «DOP» cableado,
 * una clínica chilena vería sus precios divididos por cien —o multiplicados, según el
 * sentido— y el error sería sistemático, no ocasional.
 *
 * ## Por qué cae a DOP y no a null
 *
 * Mientras carga, o si la petición falla, hay que formatear algo. `DOP` es la moneda del
 * único mercado abierto (D-13), así que es el valor correcto hoy y no una suposición
 * global. Cuando se abra un mercado con otra moneda, este default deja de ser adecuado y
 * conviene pasar la moneda desde el servidor en el render inicial.
 */

import { useEffect, useState } from 'react';

const FALLBACK = 'DOP';

export function useShopCurrency(): string {
  const [currency, setCurrency] = useState<string>(FALLBACK);

  useEffect(() => {
    let cancelled = false;

    fetch('/api/shop')
      .then((r) => (r.ok ? r.json() : null))
      .then((shop) => {
        if (cancelled) return;
        if (typeof shop?.currency === 'string' && shop.currency.length === 3) {
          setCurrency(shop.currency.toUpperCase());
        }
      })
      .catch(() => {
        // Un fallo al leer la configuración no debe romper la pantalla: se formatea con
        // el valor por defecto, que es visiblemente una moneda y no «undefined».
      });

    return () => { cancelled = true; };
  }, []);

  return currency;
}
