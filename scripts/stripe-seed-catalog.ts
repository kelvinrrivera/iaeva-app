/**
 * Seed the IAEVA Stripe catalogue (products, prices, founder coupon).
 *
 * Safety rules, enforced at runtime — not by convention:
 *
 *  1. TEST MODE ONLY. The script refuses to run unless the secret key starts with
 *     `sk_test_`/`rk_test_`. A live key (`sk_live_`/`rk_live_`) aborts before any
 *     network call. Creating a production catalogue is a commercial decision and is
 *     not automated here.
 *  2. ACCOUNT ALLOWLIST. It reads the account first and aborts unless the account id
 *     is in IAEVA_ACCOUNT_ALLOWLIST. This is what stops a mistyped key from writing
 *     into an unrelated Stripe account (e.g. another project sharing the machine).
 *  3. IDEMPOTENT. Products and prices are looked up by `metadata.iaeva_key` before
 *     being created, so re-running reconciles instead of duplicating. Stripe prices
 *     are immutable: a changed amount creates a new price and archives the old one.
 *  4. READ-ONLY BY DEFAULT. Without `--apply` it performs a dry run and writes
 *     nothing.
 *
 * Los importes salen de lib/billing/plans.ts (cuota mensual) y lib/billing/pricing.ts
 * (anual = 10 cuotas, «2 meses gratis»). Este script no inventa precios.
 *
 * El precio vigente de cada plan y ciclo lleva la `lookup_key` `iaeva_<plan>_<month|year>`,
 * que es lo que lee el cobro (`resolvePriceId`). Al cambiar una tarifa se crea el precio
 * nuevo y la clave se mueve a él; las suscripciones con el precio viejo siguen igual.
 *
 * Usage:
 *   pnpm tsx scripts/stripe-seed-catalog.ts            # dry run
 *   pnpm tsx scripts/stripe-seed-catalog.ts --apply    # create/reconcile
 */

import Stripe from 'stripe';
import { PLAN_CATALOG } from '../lib/billing/plans';
import { getAnnualPrice } from '../lib/billing/pricing';

/** Stripe accounts this script is allowed to write to. */
const IAEVA_ACCOUNT_ALLOWLIST = [
  'acct_1UHmfxBTv4if03LE', // iaeva-saas sandbox (test mode)
];

const APPLY = process.argv.includes('--apply');

/** Cuota mensual en USD, del catálogo único. */
const MONTHLY_USD = {
  SOLO: PLAN_CATALOG.SOLO.usd,
  TEAM: PLAN_CATALOG.TEAM.usd,
  BUSINESS: PLAN_CATALOG.BUSINESS.usd,
} as const;
const FOUNDER_DISCOUNT_PCT = 50;

type PlanName = keyof typeof MONTHLY_USD;

const PLAN_DESCRIPTIONS: Record<PlanName, string> = {
  SOLO: 'Recepcionista administrativo con IA — 1 profesional',
  TEAM: 'Recepcionista administrativo con IA — hasta 5 profesionales',
  BUSINESS: 'Recepcionista administrativo con IA — profesionales ilimitados, multi-sede',
};

/** Año completo en céntimos: 10 cuotas. */
function annualCents(monthlyUsd: number): number {
  return Math.round(getAnnualPrice(monthlyUsd) * 100);
}

function monthlyCents(monthlyUsd: number): number {
  return Math.round(monthlyUsd * 100);
}

function readSecretKey(): string {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error('STRIPE_SECRET_KEY is not set. Load the IAEVA test-mode env first.');
  }
  return key.trim();
}

function assertTestMode(key: string): void {
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) {
    throw new Error(
      'Refusing to run: STRIPE_SECRET_KEY is a LIVE key. This script is test-mode only. ' +
        'Creating the production catalogue is a commercial decision and is done deliberately, not by script.',
    );
  }
  if (!key.startsWith('sk_test_') && !key.startsWith('rk_test_')) {
    throw new Error('Refusing to run: STRIPE_SECRET_KEY is not a recognised Stripe test key.');
  }
}

async function assertAllowedAccount(stripe: Stripe): Promise<string> {
  const account = await stripe.accounts.retrieve();
  const id = account.id;
  const name = account.business_profile?.name ?? '(no business name)';

  if (!IAEVA_ACCOUNT_ALLOWLIST.includes(id)) {
    throw new Error(
      `Refusing to run: account ${id} ("${name}") is not in the IAEVA allowlist. ` +
        'Check which key is loaded before retrying.',
    );
  }
  console.log(`  account: ${id} ("${name}") — allowlisted`);
  return id;
}

/**
 * Finds a product previously created by this script, via metadata.
 *
 * `products.search` is backed by an index that is only eventually consistent: a product
 * created seconds earlier can be missing from search results. Relying on it alone made a
 * re-run create a duplicate "IAEVA TEAM" product. So search is treated as a fast path
 * only, and a `list` scan (read-your-writes consistent) is the authority before deciding
 * that nothing exists.
 */
async function findProduct(stripe: Stripe, iaevaKey: string): Promise<Stripe.Product | null> {
  try {
    const found = await stripe.products.search({
      query: `metadata['iaeva_key']:'${iaevaKey}'`,
      limit: 1,
    });
    if (found.data[0]) return found.data[0];
  } catch {
    // Search unavailable (e.g. restricted key without search scope) — fall through.
  }

  for await (const product of stripe.products.list({ limit: 100, active: true })) {
    if (product.metadata?.iaeva_key === iaevaKey) return product;
  }
  return null;
}

async function ensureProduct(stripe: Stripe, plan: PlanName): Promise<string> {
  const iaevaKey = `plan_${plan.toLowerCase()}`;
  const existing = await findProduct(stripe, iaevaKey);

  if (existing) {
    console.log(`  product ${plan}: reusing ${existing.id}`);
    return existing.id;
  }
  if (!APPLY) {
    console.log(`  product ${plan}: WOULD CREATE (dry run)`);
    return `dry_run_product_${plan}`;
  }

  const created = await stripe.products.create({
    name: `IAEVA ${plan}`,
    description: PLAN_DESCRIPTIONS[plan],
    metadata: { iaeva_key: iaevaKey, plan },
  });
  console.log(`  product ${plan}: created ${created.id}`);
  return created.id;
}

/**
 * Deja un precio activo con el importe exacto y le pone la `lookup_key` del plan y ciclo.
 *
 * Reutiliza cualquier precio activo del mismo plan e intervalo con ese importe (por los
 * metadatos `plan` + `interval`, que llevan todos los precios de IAEVA). Si no hay, lo
 * crea. Los precios con otro importe no se archivan: siguen sirviendo a suscripciones
 * vivas, y las altas nuevas van por la `lookup_key`.
 */
async function ensurePrice(
  stripe: Stripe,
  productId: string,
  plan: PlanName,
  interval: 'month' | 'year',
  unitAmount: number,
): Promise<string> {
  const lookupKey = `iaeva_${plan.toLowerCase()}_${interval}`;

  // Same eventual-consistency caveat as findProduct: list is the authority.
  let match: Stripe.Price | undefined;
  for await (const price of stripe.prices.list({ limit: 100, active: true })) {
    if (
      price.metadata?.plan === plan &&
      price.metadata?.interval === interval &&
      price.unit_amount === unitAmount &&
      price.currency === 'usd' &&
      price.recurring?.interval === interval
    ) {
      // Si alguno ya tiene la clave, ese manda.
      if (!match || price.lookup_key === lookupKey) match = price;
    }
  }

  if (match) {
    if (match.lookup_key === lookupKey) {
      console.log(`  price ${plan}/${interval}: ${match.id} ($${unitAmount / 100}) ya tiene ${lookupKey}`);
      return match.id;
    }
    if (!APPLY) {
      console.log(`  price ${plan}/${interval}: WOULD MOVE ${lookupKey} to ${match.id} ($${unitAmount / 100})`);
      return match.id;
    }
    await stripe.prices.update(match.id, { lookup_key: lookupKey, transfer_lookup_key: true });
    console.log(`  price ${plan}/${interval}: ${lookupKey} -> ${match.id} ($${unitAmount / 100})`);
    return match.id;
  }

  if (!APPLY) {
    console.log(`  price ${plan}/${interval}: WOULD CREATE $${unitAmount / 100} with ${lookupKey} (dry run)`);
    return `dry_run_price_${plan}_${interval}`;
  }

  const created = await stripe.prices.create({
    product: productId,
    currency: 'usd',
    unit_amount: unitAmount,
    recurring: { interval },
    lookup_key: lookupKey,
    transfer_lookup_key: true,
    metadata: { iaeva_key: `price_${plan.toLowerCase()}_${interval}_${unitAmount}`, plan, interval },
  });
  console.log(`  price ${plan}/${interval}: created ${created.id} ($${unitAmount / 100}) with ${lookupKey}`);
  return created.id;
}

async function ensureFounderCoupon(stripe: Stripe): Promise<string> {
  const existing = await stripe.coupons.list({ limit: 100 });
  const match = existing.data.find(
    (c) => c.metadata?.iaeva_key === 'founder_lifetime' && c.valid,
  );
  if (match) {
    console.log(`  coupon founder: reusing ${match.id} (${match.percent_off}% forever)`);
    return match.id;
  }
  if (!APPLY) {
    console.log(`  coupon founder: WOULD CREATE ${FOUNDER_DISCOUNT_PCT}% forever (dry run)`);
    return 'dry_run_coupon_founder';
  }

  const created = await stripe.coupons.create({
    name: 'IAEVA Founder (lifetime)',
    percent_off: FOUNDER_DISCOUNT_PCT,
    duration: 'forever',
    metadata: { iaeva_key: 'founder_lifetime' },
  });
  console.log(`  coupon founder: created ${created.id}`);
  return created.id;
}

async function main(): Promise<void> {
  const key = readSecretKey();
  assertTestMode(key);

  const stripe = new Stripe(key, { apiVersion: '2025-10-29.clover' });

  console.log(APPLY ? '=== APPLY (writes to Stripe) ===' : '=== DRY RUN (no writes) ===');
  await assertAllowedAccount(stripe);

  const env: Record<string, string> = {};

  for (const plan of Object.keys(MONTHLY_USD) as PlanName[]) {
    const productId = await ensureProduct(stripe, plan);
    env[`STRIPE_PRICE_${plan}`] = await ensurePrice(
      stripe, productId, plan, 'month', monthlyCents(MONTHLY_USD[plan]),
    );
    env[`STRIPE_PRICE_${plan}_ANNUAL`] = await ensurePrice(
      stripe, productId, plan, 'year', annualCents(MONTHLY_USD[plan]),
    );
  }

  env.STRIPE_FOUNDER_COUPON_ID = await ensureFounderCoupon(stripe);

  console.log('\n--- env vars for the IAEVA test-mode catalogue ---');
  for (const [k, v] of Object.entries(env)) console.log(`${k}=${v}`);

  if (!APPLY) {
    console.log('\nDry run only. Re-run with --apply to create these objects.');
  }
}

main().catch((err: unknown) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
