import { expect, afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import * as matchers from '@testing-library/jest-dom/matchers';

// Extend Vitest's expect with jest-dom matchers
expect.extend(matchers);

// Cleanup after each test
afterEach(() => {
  cleanup();
});

// Mock environment variables
process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
process.env.WHATSAPP_VERIFY_TOKEN = 'test_token';
process.env.CRON_SECRET = 'test_secret';
process.env.META_APP_ID = process.env.META_APP_ID || 'TEST_APP_ID';
process.env.FACEBOOK_APP_SECRET = process.env.FACEBOOK_APP_SECRET || 'TEST_APP_SECRET';
process.env.WHATSAPP_SYSTEM_USER_TOKEN = process.env.WHATSAPP_SYSTEM_USER_TOKEN || 'TEST_SYS_TOKEN';

// DEF-007 — Clave de cifrado para los tests.
//
// El módulo de secretos falla cerrado sin claves configuradas, que es lo correcto: el peor
// resultado sería escribir texto plano en silencio. Los tests necesitan una clave, y ésta
// es deliberadamente un valor fijo y evidente — nunca una de producción.
//
// `tests/unit/secret-box.test.ts` la sobrescribe con las suyas para probar la rotación.
process.env.SECRET_ENCRYPTION_KEYS =
  process.env.SECRET_ENCRYPTION_KEYS ||
  JSON.stringify({ test: Buffer.alloc(32, 7).toString('base64') });
process.env.SECRET_ENCRYPTION_ACTIVE_KEY =
  process.env.SECRET_ENCRYPTION_ACTIVE_KEY || 'test';

// jsdom expone `localStorage` como un objeto vacío en esta configuración, así que
// `localStorage.getItem` no es una función y cualquier código que lo use falla en test.
// Se instala una implementación en memoria sobre `Storage.prototype`, de modo que las
// pruebas puedan además espiarla o hacerla lanzar (modo privado, almacenamiento bloqueado).
class MemoryStorage implements Storage {
  private store = new Map<string, string>();

  get length(): number {
    return this.store.size;
  }
  clear(): void {
    this.store.clear();
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
}

Object.defineProperty(globalThis, 'Storage', { value: MemoryStorage, writable: true });

for (const name of ['localStorage', 'sessionStorage'] as const) {
  Object.defineProperty(globalThis, name, {
    value: new MemoryStorage(),
    writable: true,
    configurable: true,
  });
}
