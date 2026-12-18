/**
 * Conecta un número ya registrado en la API de WhatsApp a una clínica, sin pasar por el
 * alta insertada de Meta (2026-12-18, WhatsApp de ventas de IAEVA).
 *
 * El alta insertada no sirve cuando el número vive en el propio negocio dueño de la app:
 * Meta no ofrece ese portfolio en la ventana. Este guion repite los pasos 2, 3, 5, 6 y 7
 * de `connectWhatsAppToShop` con el token del usuario del sistema; el número ya viene
 * registrado (paso 4) y no hay código de Facebook que canjear (paso 1).
 *
 * Uso (sin --apply solo comprueba, no escribe nada):
 *   npx tsx --env-file=<prod.env> scripts/connect-sales-whatsapp.ts \
 *     --shop=<shopId> --waba=<messagingAccountId> --phone-id=<phoneNumberId> [--apply]
 */
import { db } from '@/lib/database';
import { encryptSecret } from '@/lib/security/secret-box';
import { seedDefaultTemplates } from '@/lib/whatsapp/template-seeder';
import { getPhoneNumberStatus, subscribeApp } from '@/lib/whatsapp/meta-graph';
import { runHealthCheck } from '@/lib/whatsapp/health-check';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const APPLY = process.argv.includes('--apply');
const shopId = arg('shop');
const wabaId = arg('waba');
const phoneNumberId = arg('phone-id');
const TOKEN = process.env.WHATSAPP_SYSTEM_USER_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN;
const FIELDS = ['messages', 'message_template_status_update'];

async function main() {
  if (!shopId || !wabaId || !phoneNumberId) throw new Error('Faltan --shop, --waba o --phone-id');
  if (!TOKEN) throw new Error('Falta el token del usuario del sistema');

  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { name: true, metaPhoneNumberId: true, subscriptionStatus: true },
  });
  if (!shop) throw new Error(`No existe la clínica ${shopId}`);
  if (shop.metaPhoneNumberId && shop.metaPhoneNumberId !== phoneNumberId) {
    throw new Error(`La clínica ya tiene otro número conectado (${shop.metaPhoneNumberId})`);
  }
  const taken = await db.shop.findFirst({
    where: { metaPhoneNumberId: phoneNumberId, NOT: { id: shopId } },
    select: { id: true },
  });
  if (taken) throw new Error(`Ese número ya está conectado a otra clínica (${taken.id})`);

  const phone = await getPhoneNumberStatus(phoneNumberId, TOKEN);
  console.log(`Clínica: ${shop.name}. Número: ${phone.display_phone_number} (${JSON.stringify({
    estado: (phone as Record<string, unknown>).status ?? null,
    calidad: (phone as Record<string, unknown>).quality_rating ?? null,
    nombre: (phone as Record<string, unknown>).verified_name ?? null,
  })})`);

  if (!APPLY) {
    console.log('Comprobación OK. Nada escrito. Repite con --apply para conectar.');
    return;
  }

  await subscribeApp(wabaId, TOKEN, FIELDS);
  const digits = (phone.display_phone_number ?? '').replace(/\D/g, '');
  await db.shop.update({
    where: { id: shopId },
    data: {
      whatsappProvider: 'META',
      metaAccessToken: encryptSecret(TOKEN, { shopId, field: 'metaAccessToken' }),
      metaTokenExpiresAt: null,
      metaPhoneNumberId: phoneNumberId,
      metaBusinessAccountId: wabaId,
      wabaId,
      whatsappPhoneNumberId: phoneNumberId,
      whatsappPhoneNumber: digits,
      coexistenceMode: false,
      metaSubscribedFields: FIELDS,
      needsReconnect: false,
      whatsappEnabled: false,
    },
  });

  await seedDefaultTemplates(shopId).catch((e) => console.error('Plantillas: fallo al sembrar', (e as Error).message));

  const health = await runHealthCheck(shopId);
  const enabled =
    health.ready ||
    (health.critical.length === 1 && health.critical[0].code === 'PHONE_PENDING') ||
    (health.critical.length === 0 && health.warnings.length > 0);
  await db.shop.update({
    where: { id: shopId },
    data: { whatsappEnabled: enabled, whatsappLastHealthCheckAt: new Date(), whatsappReadyAt: health.ready ? new Date() : null },
  });
  console.log('Conectado. whatsappEnabled =', enabled);
  console.log('Críticos:', health.critical.map((c) => c.code).join(', ') || 'ninguno');
  console.log('Avisos:', health.warnings.map((w) => w.code).join(', ') || 'ninguno');
}

main()
  .catch((e) => {
    console.error('ERR', (e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect?.());
