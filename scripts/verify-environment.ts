/**
 * Verificación de entorno por identificador de cuenta (T02).
 *
 * Complementa `scripts/check-isolation.sh`, que compara nombres. Este script comprueba
 * **a qué cuenta pertenecen realmente las credenciales cargadas**, que es lo que detecta
 * el caso en que dos proyectos distintos tienen nombres que no se parecen en nada.
 *
 * Qué hace:
 *   1. Carga el entorno con la MISMA precedencia que Next.js (.env → .env.local), de modo
 *      que comprueba lo que la aplicación usaría de verdad, no lo que dice un fichero.
 *   2. Avisa de variables sombreadas (definidas en varios sitios con valores distintos).
 *   3. Resuelve el ID de cuenta de Stripe con una llamada **read-only** (`GET /v1/account`)
 *      y lo contrasta con la allowlist.
 *   4. Comprueba que los price IDs configurados existen en esa cuenta.
 *
 * Seguridad:
 *   - Solo lecturas. No crea, modifica ni cobra nada.
 *   - Nunca imprime valores de entorno; como máximo nombres de variable e IDs de cuenta.
 *   - Falla cerrado: lo que no se puede verificar se reporta como fallo, no como aprobado.
 *
 * Uso:  pnpm tsx scripts/verify-environment.ts
 * Salida: exit 0 si todas las comprobaciones pasan; exit 1 si alguna falla.
 */

import { loadEnvConfig } from '@next/env';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertAllowedAccount,
  classifyStripeKeyMode,
  detectShadowedVars,
  type EnvFileMap,
} from '../lib/security/account-isolation';

/**
 * Cuentas Stripe autorizadas. Sandbox y producción de IAEVA.
 * Un ID que no esté aquí bloquea, aunque la clave sea válida.
 */
const STRIPE_ACCOUNT_ALLOWLIST = [
  'acct_1UHmfxBTv4if03LE', // iaeva-saas sandbox (test)
  'acct_1UHmfBBrxDmOJQzY', // iaeva-saas (live)
];

interface Check {
  name: string;
  passed: boolean;
  detail: string;
}

const checks: Check[] = [];
const add = (name: string, passed: boolean, detail: string) =>
  checks.push({ name, passed, detail });

/** Parsea un fichero .env conservando claves repetidas (dotenv: gana la última). */
function parseEnvFile(path: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!existsSync(path)) return out;

  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    (out[key] ??= []).push(value);
  }
  return out;
}

async function stripeGet(key: string, path: string): Promise<Record<string, unknown>> {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    headers: { Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` },
  });
  return (await res.json()) as Record<string, unknown>;
}

async function main(): Promise<void> {
  const root = process.cwd();
  loadEnvConfig(root);

  // --- 1. Variables sombreadas -------------------------------------------------
  const files: EnvFileMap = {};
  for (const f of ['.env', '.env.local']) {
    const parsed = parseEnvFile(resolve(root, f));
    if (Object.keys(parsed).length) files[f] = parsed;
  }

  const shadowed = detectShadowedVars(files).filter((v) => /STRIPE|SUPABASE|META|TWILIO/.test(v.name));
  if (shadowed.length === 0) {
    add('env-shadowing', true, 'Ninguna credencial sombreada entre .env y .env.local');
  } else {
    const lines = shadowed.map((v) => {
      const parts: string[] = [];
      if (v.shadowed.length) parts.push(`${v.winner} pisa a ${v.shadowed.join(', ')}`);
      if (v.sameFileDuplicate) parts.push(`duplicada dentro de ${v.duplicatedIn.join(', ')}`);
      return `${v.name} (${parts.join('; ')})`;
    });
    add('env-shadowing', false, `Credenciales con valor en conflicto: ${lines.join('; ')}`);
  }

  // --- 2. Modo de la clave Stripe ----------------------------------------------
  const stripeKey = process.env.STRIPE_SECRET_KEY ?? '';
  const mode = classifyStripeKeyMode(stripeKey);
  add('stripe-key-mode', mode !== 'unknown', `Clave Stripe efectiva en modo: ${mode}`);

  // --- 3. Identidad de la cuenta Stripe (read-only) -----------------------------
  if (mode === 'unknown') {
    add('stripe-account', false, 'Sin clave Stripe reconocible: no se verifica la cuenta');
  } else {
    const account = await stripeGet(stripeKey, 'account');
    const err = account.error as { message?: string } | undefined;
    const accountId = err ? null : ((account.id as string) ?? null);
    const name = (account.business_profile as { name?: string } | undefined)?.name;

    const verdict = assertAllowedAccount({
      provider: 'stripe',
      accountId,
      allowlist: STRIPE_ACCOUNT_ALLOWLIST,
      accountName: name,
    });
    add('stripe-account', verdict.allowed, verdict.message);

    // --- 4. Los price IDs existen en ESA cuenta --------------------------------
    if (verdict.allowed) {
      const priceVars = [
        'STRIPE_PRICE_SOLO', 'STRIPE_PRICE_SOLO_ANNUAL',
        'STRIPE_PRICE_TEAM', 'STRIPE_PRICE_TEAM_ANNUAL',
        'STRIPE_PRICE_BUSINESS', 'STRIPE_PRICE_BUSINESS_ANNUAL',
      ];
      const bad: string[] = [];
      for (const v of priceVars) {
        const id = process.env[v];
        if (!id) { bad.push(`${v} (sin definir)`); continue; }
        const price = await stripeGet(stripeKey, `prices/${id}`);
        if (price.error) bad.push(`${v} (no existe en esta cuenta)`);
      }
      add('stripe-prices', bad.length === 0,
        bad.length === 0
          ? `Los ${priceVars.length} price IDs existen en la cuenta autorizada`
          : `Price IDs no resolubles: ${bad.join(', ')}`);
    }
  }

  // --- Informe -----------------------------------------------------------------
  console.log('\nVerificación de entorno (solo lectura)\n');
  for (const c of checks) {
    console.log(`  ${c.passed ? 'OK  ' : 'FALLO'}  ${c.name}`);
    console.log(`          ${c.detail}`);
  }

  const failed = checks.filter((c) => !c.passed);
  console.log(`\n${checks.length - failed.length}/${checks.length} comprobaciones superadas.`);
  if (failed.length) {
    console.log('El entorno NO está aislado correctamente. No desplegar ni migrar.');
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(`\nFALLO: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
