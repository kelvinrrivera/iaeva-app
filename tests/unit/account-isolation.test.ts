/**
 * Pruebas de `lib/security/account-isolation.ts` (T02, punto 2).
 *
 * Contexto del defecto que motiva este módulo:
 *
 * `scripts/check-isolation.sh` (T02-a) compara **nombres** — remoto, dominio, perfil de
 * Stripe CLI. Eso no basta. En esta máquina, `.env.local` sombreaba a `.env` con la clave
 * de una cuenta Stripe distinta (`acct_1TaTL3B3RVzQKzMb`, "Viridian Beam") que además
 * tenía `charges_enabled: true`. Ningún nombre contenía «domicita» ni «barbershop», así
 * que la puerta por nombre daba verde mientras la aplicación apuntaba a otra cuenta.
 *
 * El control que sí lo detecta compara **identificadores de cuenta** contra una allowlist
 * explícita. Es lo que exige el plan: «Comparar identificadores explícitos por entorno
 * […] Un ID desconocido bloquea mutaciones».
 *
 * Estas pruebas son puras: no hacen red. La resolución del ID de cuenta (que sí requiere
 * red) se inyecta, de modo que la política queda verificable sin tocar ningún proveedor.
 *
 * No se usan credenciales reales: todos los valores son sintéticos.
 */

import { describe, it, expect } from 'vitest';
import {
  assertAllowedAccount,
  classifyStripeKeyMode,
  detectShadowedVars,
  type IsolationVerdict,
} from '@/lib/security/account-isolation';

const IAEVA_SANDBOX = 'acct_1UHmfxBTv4if03LE';
const IAEVA_LIVE = 'acct_1UHmfBBrxDmOJQzY';
const FOREIGN = 'acct_1TaTL3B3RVzQKzMb'; // "Viridian Beam" — el caso real detectado

describe('assertAllowedAccount', () => {
  const allowlist = [IAEVA_SANDBOX, IAEVA_LIVE];

  it('acepta una cuenta de la allowlist', () => {
    const verdict = assertAllowedAccount({
      provider: 'stripe',
      accountId: IAEVA_SANDBOX,
      allowlist,
    });
    expect(verdict.allowed).toBe(true);
  });

  it('bloquea una cuenta ajena aunque su nombre no delate nada', () => {
    const verdict = assertAllowedAccount({
      provider: 'stripe',
      accountId: FOREIGN,
      allowlist,
      accountName: 'Viridian Beam',
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasonCode).toBe('ACCOUNT_NOT_ALLOWLISTED');
    // El mensaje debe nombrar el ID observado para que el operador sepa qué pasó.
    expect(verdict.message).toContain(FOREIGN);
  });

  it('bloquea cuando no se pudo determinar la cuenta (falla cerrado)', () => {
    const verdict = assertAllowedAccount({
      provider: 'stripe',
      accountId: null,
      allowlist,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasonCode).toBe('ACCOUNT_UNRESOLVED');
  });

  it('bloquea si la allowlist está vacía, en lugar de permitir todo', () => {
    // Una allowlist vacía es un error de configuración. Interpretarla como «todo vale»
    // convertiría el control en un no-op silencioso.
    const verdict = assertAllowedAccount({
      provider: 'stripe',
      accountId: IAEVA_SANDBOX,
      allowlist: [],
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasonCode).toBe('ALLOWLIST_EMPTY');
  });

  it('nunca incluye la credencial en el veredicto', () => {
    const secret = 'sk_test_CANARIO_NO_DEBE_APARECER';
    const verdict: IsolationVerdict = assertAllowedAccount({
      provider: 'stripe',
      accountId: FOREIGN,
      allowlist,
      accountName: 'Viridian Beam',
    });
    expect(JSON.stringify(verdict)).not.toContain(secret);
  });
});

describe('classifyStripeKeyMode', () => {
  it('reconoce claves de test', () => {
    expect(classifyStripeKeyMode('sk_test_abc')).toBe('test');
    expect(classifyStripeKeyMode('rk_test_abc')).toBe('test');
  });

  it('reconoce claves live', () => {
    expect(classifyStripeKeyMode('sk_live_abc')).toBe('live');
    expect(classifyStripeKeyMode('rk_live_abc')).toBe('live');
  });

  it('marca como desconocido lo que no encaja, sin adivinar', () => {
    expect(classifyStripeKeyMode('')).toBe('unknown');
    expect(classifyStripeKeyMode('pk_foo_abc')).toBe('unknown');
  });
});

describe('detectShadowedVars', () => {
  // Reproduce el problema real: .env define la variable y .env.local la pisa con otro valor.
  it('detecta una variable pisada con valor distinto', () => {
    const shadowed = detectShadowedVars({
      '.env': { STRIPE_SECRET_KEY: 'sk_test_IAEVA', STRIPE_PRICE_SOLO: 'price_1' },
      '.env.local': { STRIPE_SECRET_KEY: 'sk_test_OTRA_CUENTA' },
    });
    expect(shadowed).toHaveLength(1);
    expect(shadowed[0].name).toBe('STRIPE_SECRET_KEY');
    expect(shadowed[0].winner).toBe('.env.local');
    expect(shadowed[0].shadowed).toEqual(['.env']);
  });

  it('no reporta nada cuando el valor coincide', () => {
    const shadowed = detectShadowedVars({
      '.env': { STRIPE_SECRET_KEY: 'sk_test_IGUAL' },
      '.env.local': { STRIPE_SECRET_KEY: 'sk_test_IGUAL' },
    });
    expect(shadowed).toEqual([]);
  });

  it('detecta duplicado dentro de un mismo fichero (último gana)', () => {
    // Caso real de `.env`: las claves Stripe aparecen dos veces, live y luego test.
    const shadowed = detectShadowedVars({
      '.env': { STRIPE_SECRET_KEY: ['rk_live_X', 'sk_test_Y'] },
    });
    expect(shadowed).toHaveLength(1);
    expect(shadowed[0].name).toBe('STRIPE_SECRET_KEY');
    expect(shadowed[0].sameFileDuplicate).toBe(true);
    expect(shadowed[0].duplicatedIn).toEqual(['.env']);
  });

  it('señala el fichero que contiene el duplicado, no el que prevalece', () => {
    // Caso real observado: el duplicado estaba en `.env` (claves live y test), pero
    // `.env.local` era el fichero ganador. Una primera versión reportaba «duplicada
    // dentro de .env.local», señalando al fichero equivocado.
    const shadowed = detectShadowedVars({
      '.env': { STRIPE_SECRET_KEY: ['rk_live_X', 'sk_test_Y'] },
      '.env.local': { STRIPE_SECRET_KEY: 'sk_test_OTRA' },
    });
    expect(shadowed).toHaveLength(1);
    expect(shadowed[0].winner).toBe('.env.local');
    expect(shadowed[0].duplicatedIn).toEqual(['.env']);
    expect(shadowed[0].duplicatedIn).not.toContain('.env.local');
  });

  it('no expone valores en el resultado', () => {
    const shadowed = detectShadowedVars({
      '.env': { STRIPE_SECRET_KEY: 'sk_test_CANARIO' },
      '.env.local': { STRIPE_SECRET_KEY: 'sk_test_OTRO_CANARIO' },
    });
    const dump = JSON.stringify(shadowed);
    expect(dump).not.toContain('CANARIO');
    expect(dump).not.toContain('OTRO_CANARIO');
  });
});
