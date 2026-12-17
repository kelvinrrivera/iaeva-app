/**
 * Puesta en marcha del motor de prospección (D-18) en producción.
 *
 * - Crea (o recrea) los dos webhooks de Resend: eventos (rebotes y quejas) y correo entrante.
 * - Genera PROSPECTING_SECRET (firma de los enlaces de baja) si se pide con --new-secret.
 * - Sube a Vercel (production) por stdin: RESEND_WEBHOOK_SECRET, RESEND_INBOUND_SECRET,
 *   PROSPECTING_SECRET, DATAFORSEO_MAIL y DATAFORSEO_PASSWORD. Nunca imprime valores.
 *
 *   npx tsx --env-file=.env --env-file=.env.local scripts/prospecting-setup.ts            (ensayo)
 *   npx tsx --env-file=.env --env-file=.env.local scripts/prospecting-setup.ts --apply --new-secret
 *   … --apply --new-secret --skip-webhooks   (sin tocar Resend)
 */
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Resend } from 'resend';

const APPLY = process.argv.includes('--apply');
const NEW_SECRET = process.argv.includes('--new-secret');
/** Sin clave de Resend válida: sube solo las variables que no dependen de los webhooks. */
const SKIP_WEBHOOKS = process.argv.includes('--skip-webhooks');
const BASE = 'https://app.iaeva.com';
const HOOKS = [
  { env: 'RESEND_WEBHOOK_SECRET', endpoint: `${BASE}/api/prospect/resend-events`, events: ['email.bounced', 'email.complained'] as const },
  { env: 'RESEND_INBOUND_SECRET', endpoint: `${BASE}/api/prospect/inbound`, events: ['email.received'] as const },
];

function pushVercel(name: string, value: string) {
  if (!value) throw new Error(`${name} vacío: no se sube`);
  spawnSync('npx', ['vercel', 'env', 'rm', name, 'production', '--yes'], { stdio: ['ignore', 'ignore', 'ignore'] });
  const res = spawnSync('npx', ['vercel', 'env', 'add', name, 'production'], { input: value, stdio: ['pipe', 'ignore', 'pipe'] });
  if (res.status !== 0) throw new Error(`vercel env add ${name} falló: ${String(res.stderr).trim().slice(0, 300)}`);
  console.log(`  vercel: ${name} guardada en production`);
}

async function main() {
  if (!SKIP_WEBHOOKS) await webhooks();
  if (!APPLY) {
    console.log('\nEnsayo: no se ha creado ni subido nada. Repite con --apply.');
    return;
  }
  if (NEW_SECRET) pushVercel('PROSPECTING_SECRET', randomBytes(32).toString('base64url'));
  pushVercel('DATAFORSEO_MAIL', process.env.DATAFORSEO_MAIL ?? '');
  pushVercel('DATAFORSEO_PASSWORD', process.env.DATAFORSEO_PASSWORD ?? '');
}

async function webhooks() {
  if (!process.env.RESEND_API_KEY) throw new Error('Falta RESEND_API_KEY');
  const resend = new Resend(process.env.RESEND_API_KEY);
  const { data: list, error } = await resend.webhooks.list();
  if (error) throw new Error(`Resend: ${error.message}`);
  const existing = list?.data ?? [];

  for (const h of HOOKS) {
    const old = existing.filter((w) => w.endpoint === h.endpoint);
    console.log(`${h.endpoint}: ${old.length ? `ya existe (${old.length}), se recrea para obtener el secreto` : 'nuevo'}`);
    if (!APPLY) continue;
    for (const w of old) await resend.webhooks.remove(w.id);
    const { data, error: e } = await resend.webhooks.create({ endpoint: h.endpoint, events: [...h.events] });
    if (e || !data) throw new Error(`Resend create: ${e?.message}`);
    console.log(`  creado ${data.id} (${h.events.join(', ')})`);
    pushVercel(h.env, data.signing_secret);
  }

}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
