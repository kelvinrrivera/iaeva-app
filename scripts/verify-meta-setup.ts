/**
 * Comprueba que las credenciales de Meta sirven, antes de dar de alta una clínica.
 *
 * ## Por qué existe
 *
 * Los fallos de configuración de Meta no se manifiestan al configurarlos: se manifiestan
 * cuando un paciente escribe y nadie le responde. Un token sin el permiso correcto, un
 * webhook mal suscrito o una app id de otro proyecto producen el mismo síntoma —silencio—
 * y cuesta horas saber cuál de los tres es.
 *
 * Esto los separa y dice cuál falla.
 *
 * **No envía ningún mensaje.** Solo lee. Se puede ejecutar contra producción sin riesgo de
 * escribir a nadie.
 *
 * Uso:
 *   npx tsx scripts/verify-meta-setup.ts
 */

import 'dotenv/config';

const APP_ID = process.env.META_APP_ID || process.env.NEXT_PUBLIC_APP_ID;
const APP_SECRET = process.env.FACEBOOK_APP_SECRET || process.env.META_APP_SECRET;
const TOKEN = process.env.WHATSAPP_SYSTEM_USER_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN;
const WABA = process.env.WHATSAPP_WABA_ID || process.env.META_BUSINESS_ACCOUNT_ID;
const VERIFY = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;

const GRAPH = 'https://graph.facebook.com/v22.0';

/** Campos que el webhook necesita. Sin `messages` no llega nada. */
const CAMPOS = ['messages', 'message_template_status_update'];

let fallos = 0;

function ok(m: string) { console.log(`  ✓ ${m}`); }
function mal(m: string) { console.log(`  ✗ ${m}`); fallos++; }
function aviso(m: string) { console.log(`  ⚠ ${m}`); }

async function graph(path: string): Promise<{ ok: boolean; data: unknown }> {
  try {
    const r = await fetch(`${GRAPH}${path}`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
      signal: AbortSignal.timeout(20_000),
    });
    return { ok: r.ok, data: await r.json().catch(() => ({})) };
  } catch (e) {
    return { ok: false, data: { error: { message: String(e) } } };
  }
}

async function main() {
  console.log('\n── Variables ──────────────────────────────────────────\n');

  for (const [n, v] of [
    ['META_APP_ID', APP_ID],
    ['FACEBOOK_APP_SECRET', APP_SECRET],
    ['WHATSAPP_SYSTEM_USER_TOKEN', TOKEN],
    ['WHATSAPP_WABA_ID', WABA],
    ['WHATSAPP_WEBHOOK_VERIFY_TOKEN', VERIFY],
  ] as const) {
    // Se informa la longitud, nunca el valor.
    v ? ok(`${n} (${String(v).length} caracteres)`) : mal(`${n} falta`);
  }

  if (!TOKEN) {
    console.log('\nSin token no se puede comprobar nada más.\n');
    process.exit(1);
  }

  console.log('\n── Token ──────────────────────────────────────────────\n');

  const me = await graph('/me?fields=id,name');
  if (!me.ok) {
    const e = (me.data as { error?: { message?: string } })?.error;
    mal(`el token no sirve: ${e?.message ?? 'rechazado'}`);
    console.log('\n  Suele ser un token temporal del panel, que caduca en 24 h.');
    console.log('  Genera uno de usuario del sistema sin caducidad.\n');
    process.exit(1);
  }
  ok('el token es válido');

  // Los permisos son lo que de verdad falla: un token válido sin
  // `whatsapp_business_messaging` deja enviar nada y el error llega tarde.
  const perms = await graph('/me/permissions');
  const lista = ((perms.data as { data?: Array<{ permission: string; status: string }> })
    ?.data ?? []).filter((p) => p.status === 'granted').map((p) => p.permission);

  if (lista.length === 0) {
    aviso('no se pudieron leer los permisos (normal en tokens de usuario del sistema)');
  } else {
    for (const p of ['whatsapp_business_messaging', 'whatsapp_business_management']) {
      lista.includes(p) ? ok(`permiso ${p}`) : mal(`falta el permiso ${p}`);
    }
  }

  if (!WABA) {
    console.log('\n  Sin WABA_ID no se puede comprobar la cuenta ni el webhook.\n');
    process.exit(fallos ? 1 : 0);
  }

  console.log('\n── Cuenta de WhatsApp ─────────────────────────────────\n');

  const waba = await graph(
    `/${WABA}?fields=id,name,account_review_status,business_verification_status,primary_funding_id`,
  );

  if (!waba.ok) {
    mal('no se pudo leer la WABA: ¿el id es correcto y el token tiene acceso?');
  } else {
    const w = waba.data as Record<string, string>;
    ok(`WABA: ${w.name ?? w.id}`);

    if (w.business_verification_status === 'verified') {
      ok('negocio verificado');
    } else {
      // No bloquea las pruebas, pero sí operar: con 250 conversaciones nuevas al día se
      // llega al tope antes de lo que parece.
      aviso(`negocio sin verificar (${w.business_verification_status ?? 'desconocido'}) — ` +
            'límite de 250 conversaciones nuevas al día');
    }

    if (!w.primary_funding_id) {
      aviso('sin método de pago — no saldrán recordatorios ni confirmaciones');
    } else {
      ok('método de pago configurado');
    }
  }

  console.log('\n── Webhook ────────────────────────────────────────────\n');

  const apps = await graph(`/${WABA}/subscribed_apps`);
  if (!apps.ok) {
    mal('no se pudo leer la suscripción del webhook');
  } else {
    const data = (apps.data as {
      data?: Array<{ whatsapp_business_api_data?: { id?: string }; subscribed_fields?: string[] }>
    })?.data ?? [];

    const nuestra = data.find((a) => a.whatsapp_business_api_data?.id === APP_ID);

    if (!nuestra) {
      mal(`la app ${APP_ID ?? '(sin id)'} no está suscrita a esta WABA`);
      if (data.length) {
        aviso(`hay otras suscritas: ${data.map((a) => a.whatsapp_business_api_data?.id).join(', ')}`);
      }
    } else {
      ok('la app está suscrita');
      const campos = nuestra.subscribed_fields ?? [];
      for (const c of CAMPOS) {
        campos.includes(c) ? ok(`campo ${c}`) : mal(`falta el campo ${c}`);
      }
    }
  }

  console.log('\n── Números ────────────────────────────────────────────\n');

  const nums = await graph(`/${WABA}/phone_numbers?fields=id,display_phone_number,status,quality_rating`);
  if (!nums.ok) {
    mal('no se pudieron leer los números');
  } else {
    const ns = (nums.data as { data?: Array<Record<string, string>> })?.data ?? [];
    if (ns.length === 0) {
      mal('no hay ningún número registrado');
    } else {
      for (const n of ns) {
        const estado = n.status === 'CONNECTED' ? ok : aviso;
        estado(`${n.display_phone_number} — ${n.status}${n.quality_rating ? ` · calidad ${n.quality_rating}` : ''}`);
      }
    }
  }

  console.log(
    fallos === 0
      ? '\n✓ La configuración de Meta está completa.\n'
      : `\n✗ ${fallos} problema(s). Ver docs/production/META-SETUP.md\n`,
  );

  process.exitCode = fallos === 0 ? 0 : 1;
}

main().catch((e) => {
  console.error('Fallo:', e instanceof Error ? e.message : e);
  process.exit(1);
});
