/**
 * Seed the IAEVA Stripe catalogue (products, prices, founder coupon).
 *
 * Safety rules, enforced at runtime — not by convention:
 *
 *  1. TEST MODE BY DEFAULT. Without `--live` the script refuses anything but a
 *     `sk_test_`/`rk_test_` key. With `--live` it refuses anything but a live key: the
 *     mode is always stated on the command line, never inferred from the key.
 *  2. ACCOUNT CHECK. In test mode the account must be in IAEVA_ACCOUNT_ALLOWLIST. In live
 *     mode `--account=acct_…` is mandatory and must match the key's account, so a key
 *     from another project cannot write here by mistake.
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
 * Modo real (D-17, decisión del usuario del 2026-12-16 «pasa los pagos a modo real»):
 * además del catálogo crea el webhook de producción y el portal de cliente, y con
 * `--push-vercel` sube las variables a Vercel (entorno production) por stdin, sin
 * imprimir la clave ni el secreto del webhook. La clave real se lee de un fichero
 * ignorado por git (p. ej. `.env.stripe-live`), nunca de la línea de órdenes.
 *
 * Usage:
 *   pnpm tsx scripts/stripe-seed-catalog.ts            # dry run
 *   pnpm tsx scripts/stripe-seed-catalog.ts --apply    # create/reconcile
 *   npx tsx --env-file=.env.stripe-live scripts/stripe-seed-catalog.ts --live --account=acct_…            # dry run real
 *   npx tsx --env-file=.env.stripe-live scripts/stripe-seed-catalog.ts --live --account=acct_… --apply --push-vercel
 */

import { spawnSync } from 'node:child_process';
import Stripe from 'stripe';
import { PLAN_CATALOG } from '../lib/billing/plans';
import { getAnnualPrice } from '../lib/billing/pricing';

/** Stripe accounts this script is allowed to write to. */
const IAEVA_ACCOUNT_ALLOWLIST = [
  'acct_1UHmfxBTv4if03LE', // iaeva-saas sandbox (test mode)
];

const APPLY = process.argv.includes('--apply');
const LIVE = process.argv.includes('--live');
const PUSH_VERCEL = process.argv.includes('--push-vercel');
const LIVE_ACCOUNT = process.argv.find((a) => a.startsWith('--account='))?.slice('--account='.length);

/** Debe coincidir con la versión de lib/stripe/client.ts: el webhook firma eventos en ella. */
const APP_API_VERSION = '2026-01-28.clover';
const WEBHOOK_URL = 'https://app.iaeva.com/api/stripe/webhook';
/** Los eventos que maneja app/api/stripe/webhook/route.ts. */
const WEBHOOK_EVENTS: Stripe.WebhookEndpointCreateParams.EnabledEvent[] = [
  'checkout.session.completed',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
];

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

function assertMode(key: string): void {
  const isLive = key.startsWith('sk_live_') || key.startsWith('rk_live_');
  if (LIVE) {
    if (!isLive) throw new Error('Refusing to run: --live was given but STRIPE_SECRET_KEY is not a live key.');
    if (!LIVE_ACCOUNT) throw new Error('Refusing to run: --live needs --account=acct_… (the live account id).');
    return;
  }
  assertTestMode(key);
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

  if (LIVE) {
    if (id !== LIVE_ACCOUNT) {
      throw new Error(`Refusing to run: the key belongs to ${id} ("${name}"), not to ${LIVE_ACCOUNT}.`);
    }
    console.log(`  account: ${id} ("${name}") — LIVE, country ${account.country}, charges_enabled=${account.charges_enabled}`);
    if (!account.charges_enabled) {
      const due = account.requirements?.currently_due ?? [];
      const msg = `the live account cannot charge yet (pending: ${due.join(', ') || 'activation in the dashboard'})`;
      if (APPLY) throw new Error(`Refusing to apply: ${msg}.`);
      console.log(`  WARNING: ${msg}.`);
    }
    return id;
  }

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
 * Euros para España (2026-12-17): cada precio lleva también su importe en EUR con la
 * misma cifra (39 USD y 39 €). Es el mismo Price con varias monedas, así que la
 * `lookup_key`, el plan que lee el webhook y el cupón de fundador (porcentaje) no cambian;
 * el Checkout de una clínica española pide `currency: 'eur'`.
 */
async function ensureEurOption(stripe: Stripe, priceId: string, unitAmount: number, label: string): Promise<void> {
  const price = await stripe.prices.retrieve(priceId, { expand: ['currency_options'] });
  const current = price.currency_options?.eur?.unit_amount;
  if (current === unitAmount) {
    console.log(`  price ${label}: EUR ${unitAmount / 100} ya configurado`);
    return;
  }
  if (!APPLY) {
    console.log(`  price ${label}: WOULD SET EUR ${unitAmount / 100} (ahora: ${current ?? 'sin EUR'})`);
    return;
  }
  await stripe.prices.update(priceId, { currency_options: { eur: { unit_amount: unitAmount } } });
  console.log(`  price ${label}: EUR ${unitAmount / 100} añadido`);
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
    } else if (!APPLY) {
      console.log(`  price ${plan}/${interval}: WOULD MOVE ${lookupKey} to ${match.id} ($${unitAmount / 100})`);
    } else {
      await stripe.prices.update(match.id, { lookup_key: lookupKey, transfer_lookup_key: true });
      console.log(`  price ${plan}/${interval}: ${lookupKey} -> ${match.id} ($${unitAmount / 100})`);
    }
    await ensureEurOption(stripe, match.id, unitAmount, `${plan}/${interval}`);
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
    currency_options: { eur: { unit_amount: unitAmount } },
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

/**
 * Webhook de producción. Stripe solo da el secreto al crear el endpoint, así que si ya
 * existe uno creado por este script no se toca y no se devuelve secreto: la variable de
 * Vercel ya debería tenerlo. Para rotarlo, bórralo en el panel y vuelve a ejecutar.
 */
async function ensureWebhook(stripe: Stripe): Promise<string | null> {
  for await (const ep of stripe.webhookEndpoints.list({ limit: 100 })) {
    if (ep.url === WEBHOOK_URL) {
      const missing = WEBHOOK_EVENTS.filter((e) => !ep.enabled_events.includes(e) && !ep.enabled_events.includes('*'));
      if (missing.length && APPLY) {
        await stripe.webhookEndpoints.update(ep.id, { enabled_events: WEBHOOK_EVENTS });
        console.log(`  webhook: ${ep.id} updated (added ${missing.join(', ')})`);
      } else {
        console.log(`  webhook: reusing ${ep.id} (${ep.status})${missing.length ? ` — WOULD ADD ${missing.join(', ')}` : ''}`);
      }
      return null;
    }
  }
  if (!APPLY) {
    console.log(`  webhook: WOULD CREATE ${WEBHOOK_URL} (${WEBHOOK_EVENTS.length} events)`);
    return null;
  }
  const created = await stripe.webhookEndpoints.create({
    url: WEBHOOK_URL,
    enabled_events: WEBHOOK_EVENTS,
    api_version: APP_API_VERSION as Stripe.WebhookEndpointCreateParams.ApiVersion,
    description: 'IAEVA producción',
    metadata: { iaeva_key: 'webhook_production' },
  });
  console.log(`  webhook: created ${created.id} (secret kept out of the output)`);
  return created.secret ?? null;
}

/** Portal de cliente: tarjeta, facturas y baja. El cambio de plan se hace en la app. */
async function ensurePortal(stripe: Stripe): Promise<void> {
  const existing = await stripe.billingPortal.configurations.list({ is_default: true, active: true, limit: 1 });
  if (existing.data[0]) {
    console.log(`  portal: reusing default configuration ${existing.data[0].id}`);
    return;
  }
  if (!APPLY) {
    console.log('  portal: WOULD CREATE default configuration');
    return;
  }
  const created = await stripe.billingPortal.configurations.create({
    business_profile: {
      privacy_policy_url: 'https://app.iaeva.com/privacidad',
      terms_of_service_url: 'https://app.iaeva.com/terminos',
    },
    features: {
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
      customer_update: { enabled: true, allowed_updates: ['email', 'address', 'tax_id'] },
      subscription_cancel: { enabled: true, mode: 'at_period_end' },
    },
  });
  console.log(`  portal: created ${created.id}`);
}

/** Sube una variable a Vercel production por stdin: el valor no pasa por argv ni por la salida. */
function pushVercelEnv(name: string, value: string): void {
  spawnSync('npx', ['vercel', 'env', 'rm', name, 'production', '--yes'], { stdio: ['ignore', 'ignore', 'ignore'] });
  const res = spawnSync('npx', ['vercel', 'env', 'add', name, 'production'], {
    input: value,
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  if (res.status !== 0) {
    const err = (res.stderr?.toString() ?? '').replace(/(sk|rk|whsec)_[A-Za-z0-9_]+/g, '[oculta]');
    throw new Error(`vercel env add ${name} failed: ${err.trim().slice(0, 300)}`);
  }
  console.log(`  vercel: ${name} set in production`);
}

async function main(): Promise<void> {
  const key = readSecretKey();
  assertMode(key);

  const stripe = new Stripe(key, { apiVersion: APP_API_VERSION as Stripe.LatestApiVersion });

  console.log(`${LIVE ? 'LIVE MODE — ' : ''}${APPLY ? '=== APPLY (writes to Stripe) ===' : '=== DRY RUN (no writes) ==='}`);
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

  let webhookSecret: string | null = null;
  if (LIVE) {
    webhookSecret = await ensureWebhook(stripe);
    await ensurePortal(stripe);
  }

  console.log(`\n--- env vars for the IAEVA ${LIVE ? 'LIVE' : 'test-mode'} catalogue ---`);
  for (const [k, v] of Object.entries(env)) console.log(`${k}=${v}`);

  if (LIVE && PUSH_VERCEL) {
    if (!APPLY) {
      console.log('\n--push-vercel ignored in a dry run.');
    } else {
      console.log('\n--- Vercel (production) ---');
      for (const [k, v] of Object.entries(env)) pushVercelEnv(k, v);
      pushVercelEnv('STRIPE_SECRET_KEY', key);
      if (webhookSecret) pushVercelEnv('STRIPE_WEBHOOK_SECRET', webhookSecret);
      else console.log('  vercel: STRIPE_WEBHOOK_SECRET not changed (the webhook already existed)');
      console.log('  Redeploy production for the new variables to take effect.');
    }
  }

  if (!APPLY) {
    console.log('\nDry run only. Re-run with --apply to create these objects.');
  }
}

main().catch((err: unknown) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
