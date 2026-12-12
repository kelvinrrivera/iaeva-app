import { db } from '@/lib/database';
import { decryptShopSecrets } from '@/lib/security/shop-secrets';
import { getPhoneNumberStatus, getWabaInfo, getSubscribedApps, verifyToken } from './meta-graph';
import type { HealthCheckResult, Blocker, Issue } from './health-types';

const SYSTEM_USER_TOKEN = process.env.WHATSAPP_SYSTEM_USER_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN;
/**
 * Id de la app de Meta.
 *
 * **Sin valor por defecto, a propósito** (DEF-047). Antes esta línea terminaba en
 * `|| '1599970834652215'`, un id cableado heredado del proyecto del que procede este
 * código.
 *
 * El daño no era teórico: este id se compara contra las apps suscritas al webhook de la
 * clínica. Con un id ajeno **nunca coincide**, así que el chequeo informaba
 * `SUBSCRIPTION_LOST` en cada ciclo y el auto-reparador intentaba resuscribir una app que
 * no es la nuestra. Y lo hacía en silencio, con aspecto de estar configurado.
 *
 * `null` cuando falta: el chequeo lo reporta como configuración ausente, que es lo que es.
 */
const META_APP_ID = process.env.META_APP_ID || process.env.NEXT_PUBLIC_APP_ID || null;

const REQUIRED_FIELDS_CLOUD = ['messages', 'message_template_status_update'];
const REQUIRED_FIELDS_COEX = ['messages', 'smb_message_echoes', 'message_template_status_update'];

/** Código con el que Meta informa de un problema con el método de pago de la cuenta. */
const PAYMENT_ERROR_CODE = 141006;

function wabaHasPaymentError(waba: { health_status?: unknown }): boolean {
  const entities = (waba.health_status as { entities?: unknown } | undefined)?.entities;
  if (!Array.isArray(entities)) return false;
  return entities.some((e: any) =>
    Array.isArray(e?.errors) && e.errors.some((x: any) => x?.error_code === PAYMENT_ERROR_CODE),
  );
}

export async function runHealthCheck(shopId: string): Promise<HealthCheckResult> {
  const critical: Blocker[] = [];
  const warnings: Blocker[] = [];
  const recoverable: Issue[] = [];

  const shopRow = await db.shop.findUnique({
    where: { id: shopId },
    select: {
      id: true, metaPhoneNumberId: true, metaBusinessAccountId: true,
      metaAccessToken: true, coexistenceMode: true,
    },
  });

  // DEF-007: los tokens se guardan cifrados.
  const shop = shopRow ? decryptShopSecrets(shopRow) : null;

  if (!shop || !shop.metaPhoneNumberId || !shop.metaBusinessAccountId) {
    critical.push({
      code: 'NO_PHONE_NUMBER',
      severity: 'critical',
      message: 'Tu shop no tiene un número de WhatsApp conectado. Conéctalo desde Ajustes → WhatsApp.',
      action: { label: 'Conectar WhatsApp', url: '/dashboard/settings' },
    });
    return { canReceive: false, canSend: false, ready: false, critical, warnings, recoverable };
  }

  const token = SYSTEM_USER_TOKEN || shop.metaAccessToken || '';

  // Check 7: token validity (sistema-wide alert)
  try {
    await verifyToken(token);
  } catch {
    critical.push({
      code: 'TOKEN_INVALID',
      severity: 'critical',
      message: 'Token del sistema inválido. Contacta a soporte de IAEVA.',
    });
    return { canReceive: false, canSend: false, ready: false, critical, warnings, recoverable };
  }

  // Checks 1-2: phone status + health
  try {
    const phone = await getPhoneNumberStatus(shop.metaPhoneNumberId, token);
    if (phone.status === 'PENDING') {
      if (shop.coexistenceMode) {
        critical.push({
          code: 'PHONE_PENDING',
          severity: 'critical',
          message: 'Tu WhatsApp se está sincronizando con Meta. Esto tarda 4-6 horas la primera vez. Te avisaremos cuando esté listo.',
        });
      } else {
        critical.push({
          code: 'PHONE_NOT_REGISTERED',
          severity: 'critical',
          message: 'Tu número aún no está registrado en Cloud API. Esto se resuelve solo en unos minutos.',
        });
      }
    }
    // El estado AGREGADO del número hereda los bloqueos de la cuenta y del negocio: una
    // cuenta sin método de pago lo pone en BLOCKED aunque el número esté sano y Meta deje
    // responder a los pacientes (solo bloquea lo que inicia la clínica, que ya se avisa
    // como NO_PAYMENT más abajo). Leerlo tal cual desactivaba la clínica entera.
    //
    // Se mira la entidad del propio número cuando Meta la desglosa. Sin desglose no se
    // sabe de dónde viene el bloqueo, y se mantiene el criterio conservador.
    const phoneHealthStatus = phone.health_status as any;
    const phoneEntity = Array.isArray(phoneHealthStatus?.entities)
      ? phoneHealthStatus.entities.find((e: any) => e?.entity_type === 'PHONE_NUMBER')
      : undefined;
    const phoneHealth = phoneEntity?.can_send_message ?? phoneHealthStatus?.can_send_message;
    if (phoneHealth === 'BLOCKED') {
      critical.push({
        code: 'PHONE_BLOCKED',
        severity: 'critical',
        message: 'Meta ha bloqueado tu número. Revisa el estado en Meta Business Manager.',
        action: { label: 'Abrir Meta Business Manager', url: 'https://business.facebook.com/wa/manage/phone-numbers/' },
      });
    }
  } catch {
    critical.push({
      code: 'TOKEN_INVALID',
      severity: 'critical',
      message: 'No se pudo consultar el estado de tu número en Meta.',
    });
  }

  // Checks 5-6: WABA payment + verification
  let canSend = true;
  try {
    const waba = await getWabaInfo(shop.metaBusinessAccountId, token);
    // El pago se lee del estado de salud (error 141006), no de `primary_funding_id`: ese
    // campo solo lo puede pedir la app de un BSP, y pedirlo hacía fallar la consulta entera
    // de la cuenta. El `catch` de abajo lo descartaba en silencio, así que ni el pago, ni la
    // verificación, ni un bloqueo de la cuenta se avisaban nunca (2026-12-12).
    if (wabaHasPaymentError(waba)) {
      warnings.push({
        code: 'NO_PAYMENT',
        severity: 'warning',
        message: 'Falta método de pago en tu cuenta de Meta. Sin esto, no puedes enviar mensajes proactivos (recordatorios, confirmaciones).',
        action: { label: 'Configurar método de pago', url: 'https://business.facebook.com/billing_hub/payment_settings' },
      });
      canSend = false;
    }
    if (waba.business_verification_status && waba.business_verification_status !== 'verified') {
      warnings.push({
        code: 'NOT_VERIFIED',
        severity: 'warning',
        message: 'Tu negocio aún no está verificado por Meta. Esto limita el envío de mensajes a clientes nuevos.',
        action: { label: 'Verificar negocio', url: 'https://business.facebook.com/settings/security' },
      });
    }
    const wabaHealth = waba.health_status?.can_send_message;
    if (wabaHealth === 'BLOCKED' && !warnings.some(w => w.code === 'NO_PAYMENT')) {
      warnings.push({
        code: 'WABA_BLOCKED',
        severity: 'warning',
        message: 'Meta ha limitado el envío desde tu cuenta. Revisa Meta Business Manager.',
        action: { label: 'Abrir Meta Business Manager', url: 'https://business.facebook.com/wa/manage/' },
      });
      canSend = false;
    }
  } catch (error) {
    // El token ya se comprobó arriba. Si esto falla es otra cosa (permisos, campo nuevo),
    // y se registra: descartarlo en silencio es lo que ocultó el fallo de `primary_funding_id`.
    console.warn('[health-check] no se pudo leer la cuenta de WhatsApp', {
      shopId, error: error instanceof Error ? error.message : String(error),
    });
  }

  // Checks 3-4: subscribed_apps + subscribed_fields
  //
  // Sin id de app no se puede saber si la suscripción es nuestra. Comparar contra un id
  // que no es el de esta instalación daría siempre «no suscrita», y el auto-reparador
  // trabajaría sobre la app equivocada.
  if (!META_APP_ID) {
    critical.push({
      code: 'NO_PHONE_NUMBER',
      severity: 'critical',
      message:
        'Falta configurar META_APP_ID. Sin él no se puede comprobar la suscripción del ' +
        'webhook ni repararla.',
    });

    return {
      canReceive: false,
      canSend: false,
      ready: false,
      critical, warnings, recoverable,
    };
  }

  try {
    const apps = await getSubscribedApps(shop.metaBusinessAccountId, token);
    const ours = apps.find(a => a.whatsapp_business_api_data?.id === META_APP_ID);
    if (!ours) {
      recoverable.push({
        code: 'SUBSCRIPTION_LOST',
        message: 'La suscripción de webhook se cayó. Reparando automáticamente.',
      });
    } else {
      // Meta solo devuelve `subscribed_fields` cuando la cuenta tiene campos propios. Lo
      // normal es que no los tenga: los campos se configuran en el webhook de la APP y la
      // respuesta llega sin esa clave. Tratar la ausencia como «faltan todos» mostraba
      // «Webhook desconectado» con el webhook funcionando (2026-12-12). Solo se puede
      // juzgar una lista que Meta haya devuelto.
      const required = shop.coexistenceMode ? REQUIRED_FIELDS_COEX : REQUIRED_FIELDS_CLOUD;
      const fields = ours.subscribed_fields;
      const missing = Array.isArray(fields) ? required.filter(f => !fields.includes(f)) : [];
      if (missing.length > 0) {
        recoverable.push({
          code: 'SUBSCRIPTION_FIELDS_INCOMPLETE',
          message: `Faltan campos: ${missing.join(', ')}. Reparando automáticamente.`,
        });
      }
    }
  } catch {
    recoverable.push({
      code: 'SUBSCRIPTION_LOST',
      message: 'No se pudo verificar la suscripción de webhook.',
    });
  }

  const canReceive = critical.length === 0 || critical.every(c => c.code === 'PHONE_PENDING');
  const ready = canReceive && critical.length === 0;

  return { canReceive, canSend: canSend && canReceive, ready, critical, warnings, recoverable };
}
