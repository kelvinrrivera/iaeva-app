/**
 * T04-c — Cliente de API con clínica activa.
 *
 * Desde T04-b, el servidor deja de adivinar el tenant: con varias membresías activas
 * exige la cabecera `x-iaeva-shop-id`. Estas pruebas cubren la pieza de navegador que la
 * adjunta.
 *
 * Lo que se verifica, y por qué:
 *  - la cabecera viaja **solo** a la propia API, nunca a terceros: enviar el identificador
 *    de una clínica a un dominio externo sería una fuga innecesaria;
 *  - se conservan las cabeceras y opciones que ya traía la llamada;
 *  - sin clínica activa no se inventa ninguna;
 *  - el almacenamiento del navegador puede fallar (modo privado, cookies bloqueadas) y eso
 *    no debe romper la aplicación.
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  ACTIVE_SHOP_STORAGE_KEY,
  ACTIVE_SHOP_HEADER,
  getActiveShopId,
  setActiveShopId,
  clearActiveShopId,
  apiFetch,
} from '@/lib/tenancy/active-shop';

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('almacenamiento de la clínica activa', () => {
  it('guarda y recupera el identificador', () => {
    setActiveShopId('shop_abc');
    expect(getActiveShopId()).toBe('shop_abc');
  });

  it('devuelve null cuando no hay ninguna seleccionada', () => {
    expect(getActiveShopId()).toBeNull();
  });

  it('permite limpiar la selección, por ejemplo al cerrar sesión', () => {
    setActiveShopId('shop_abc');
    clearActiveShopId();
    expect(getActiveShopId()).toBeNull();
  });

  it('no lanza si el almacenamiento no está disponible', () => {
    // Modo privado o cookies bloqueadas: acceder a localStorage puede lanzar.
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });

    expect(() => setActiveShopId('shop_abc')).not.toThrow();
    expect(getActiveShopId()).toBeNull();
  });
});

describe('apiFetch', () => {
  function stubFetch() {
    const spy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', spy);
    return spy;
  }

  function headersOf(spy: ReturnType<typeof stubFetch>): Headers {
    return new Headers((spy.mock.calls[0][1] as RequestInit).headers);
  }

  it('adjunta la clínica activa en las llamadas a la propia API', async () => {
    setActiveShopId('shop_abc');
    const spy = stubFetch();

    await apiFetch('/api/appointments');

    expect(headersOf(spy).get(ACTIVE_SHOP_HEADER)).toBe('shop_abc');
  });

  it('no adjunta nada si no hay clínica activa', async () => {
    const spy = stubFetch();

    await apiFetch('/api/appointments');

    expect(headersOf(spy).get(ACTIVE_SHOP_HEADER)).toBeNull();
  });

  it('NO envía la cabecera a dominios externos', async () => {
    // El identificador de clínica es un dato del negocio: no tiene por qué salir hacia
    // un tercero solo porque el código reutilice el mismo helper.
    setActiveShopId('shop_abc');
    const spy = stubFetch();

    await apiFetch('https://api.ejemplo-externo.test/v1/cosas');

    expect(headersOf(spy).get(ACTIVE_SHOP_HEADER)).toBeNull();
  });

  it('conserva las cabeceras que ya traía la llamada', async () => {
    setActiveShopId('shop_abc');
    const spy = stubFetch();

    await apiFetch('/api/appointments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });

    const headers = headersOf(spy);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get(ACTIVE_SHOP_HEADER)).toBe('shop_abc');
    expect((spy.mock.calls[0][1] as RequestInit).method).toBe('POST');
  });

  it('usa una clave de almacenamiento propia del producto', () => {
    // Evita colisiones con otras aplicaciones servidas desde el mismo origen.
    expect(ACTIVE_SHOP_STORAGE_KEY).toContain('iaeva');
  });
});
