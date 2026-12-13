/**
 * GET /api/exchange-rate?currency=MXN
 *
 * Tasa USD → moneda local (por defecto DOP) desde ExchangeRate-API, para mostrar la
 * equivalencia aproximada de los planes. Cachea todas las tasas 4 horas.
 *
 * Si la API falla solo hay tasa de respaldo para DOP, que es estable. Para el resto
 * (el peso argentino cambia demasiado) se devuelve `rate: null` y la pantalla no
 * muestra equivalencia antes que mostrar una equivocada.
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, extractIP, rateLimitResponse } from '@/lib/rate-limit';
import { SHOP_CURRENCIES } from '@/lib/localization/countries';

const API_KEY = process.env.EXCHANGERATE_API_KEY || '';
const CACHE_TTL_MS = 4 * 60 * 60 * 1000; // 4 horas
const FALLBACK: Record<string, number> = { DOP: 60 };

let cached: { rates: Record<string, number>; fetchedAt: number } | null = null;

export async function GET(request: NextRequest) {
  const ip = extractIP(request);
  const { success } = await checkRateLimit(`exchange-rate:${ip}`, 'api');
  if (!success) return rateLimitResponse();

  const requested = (request.nextUrl.searchParams.get('currency') || 'DOP').toUpperCase();
  if (!(SHOP_CURRENCIES as readonly string[]).includes(requested) || requested === 'USD') {
    return NextResponse.json({ currency: requested, rate: null });
  }

  const now = Date.now();
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS && cached.rates[requested]) {
    return NextResponse.json({ currency: requested, rate: cached.rates[requested], cached: true });
  }

  try {
    // Sin clave se usa el endpoint abierto del mismo proveedor (se actualiza a diario,
    // suficiente para una equivalencia orientativa).
    const url = API_KEY
      ? `https://v6.exchangerate-api.com/v6/${API_KEY}/latest/USD`
      : 'https://open.er-api.com/v6/latest/USD';
    const res = await fetch(url, { next: { revalidate: 14400 }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`ExchangeRate API error: ${res.status}`);

    const data = await res.json();
    const rates = (data?.conversion_rates ?? data?.rates) as Record<string, number> | undefined;
    if (!rates?.[requested]) throw new Error(`${requested} rate not found in response`);

    cached = { rates, fetchedAt: now };
    return NextResponse.json({ currency: requested, rate: rates[requested], cached: false });
  } catch {
    return NextResponse.json({ currency: requested, rate: FALLBACK[requested] ?? null, cached: false, fallback: true });
  }
}
