/**
 * WhatsApp Template Seeder
 *
 * Auto-creates the default set of message templates when WhatsApp is activated
 * for a shop. Templates are created as DRAFT and submitted for approval.
 *
 * This is idempotent — calling it multiple times won't duplicate templates.
 */

import type { ShopType } from '@prisma/client';
import { db } from '@/lib/database';
import { decryptShopSecrets } from '@/lib/security/shop-secrets';

// ─── Default Templates ──────────────────────────────────────────────

export interface TemplateBlueprint {
  name: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  purpose: string;
  bodyText: string;
  variables: Record<string, string>;
}

/**
 * Convert "Clínica Dental Sonrisas" → "clinica_dental_sonrisas" — safe Meta template name.
 * Meta requires lowercase + underscores, max 512 chars.
 */
function slugifyShopName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // strip accents
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

/**
 * Build the per-shop template set. The shop name is baked directly into
 * the body text (not a variable) so Meta sees each WABA's templates as
 * unique content — avoids cross-tenant pattern detection at scale.
 *
 * The shop slug is appended to the template name (still unique per WABA,
 * but easier to identify in Meta Business Manager when supporting tenants).
 */
/**
 * Vocabulary adaptation by shop type. Templates use these labels so a
 * dental clinic says "tu cita", an aesthetic center says "tu tratamiento"
 * and a therapy center says "tu sesión". Keeps Meta templates feeling native
 * to the shop's identity without duplicating the full template list per niche.
 */
type ShopTypeKey = ShopType;

interface NicheVocabulary {
  /** «cita» / «tratamiento» / «sesión» */
  serviceWord: string;
  /** Género gramatical de serviceWord: concuerda «la cita confirmada», «el tratamiento confirmado». */
  serviceFem: boolean;
  /** Quien recibe la atención: «paciente» en salud, «cliente» en estética y bienestar. */
  clientWord: string;
  /** «dentista» / «especialista» / «terapeuta» */
  professionalWord: string;
  /** Cómo se nombra el lugar: «la clínica» / «el centro». */
  placeWord: string;
  /** Motivo de la reactivación, ya redactado. */
  reactivationReason: string;
  /** Ejemplos realistas para la revisión de Meta. */
  exampleService: string;
}

const NICHE_VOCAB: Record<ShopTypeKey, NicheVocabulary> = {
  DENTAL_CLINIC: {
    serviceWord: 'cita', serviceFem: true, clientWord: 'paciente', professionalWord: 'dentista',
    placeWord: 'la clínica', reactivationReason: 'ya toca tu revisión dental',
    exampleService: 'Limpieza dental',
  },
  AESTHETIC_CENTER: {
    serviceWord: 'tratamiento', serviceFem: false, clientWord: 'cliente', professionalWord: 'especialista',
    placeWord: 'el centro', reactivationReason: 'quizá quieras retomar tus tratamientos',
    exampleService: 'Limpieza facial',
  },
  THERAPY_CENTER: {
    serviceWord: 'sesión', serviceFem: true, clientWord: 'paciente', professionalWord: 'terapeuta',
    placeWord: 'el centro', reactivationReason: 'quizá quieras continuar con tus sesiones',
    exampleService: 'Fisioterapia',
  },
  WELLNESS_CENTER: {
    serviceWord: 'sesión', serviceFem: true, clientWord: 'cliente', professionalWord: 'terapeuta',
    placeWord: 'el centro', reactivationReason: 'quizá quieras retomar tus sesiones',
    exampleService: 'Masaje relajante',
  },
  MEDICAL_CENTER: {
    serviceWord: 'cita', serviceFem: true, clientWord: 'paciente', professionalWord: 'profesional',
    placeWord: 'el centro', reactivationReason: 'quizá te venga bien una revisión',
    exampleService: 'Medicina general',
  },
  OPHTHALMOLOGY_CLINIC: {
    serviceWord: 'cita', serviceFem: true, clientWord: 'paciente', professionalWord: 'especialista',
    placeWord: 'la clínica', reactivationReason: 'quizá ya toque revisarte la vista',
    exampleService: 'Revisión de la vista',
  },
  PHYSIOTHERAPY_CLINIC: {
    serviceWord: 'cita', serviceFem: true, clientWord: 'paciente', professionalWord: 'fisioterapeuta',
    placeWord: 'la clínica', reactivationReason: 'quizá quieras continuar con tus sesiones',
    exampleService: 'Fisioterapia general',
  },
  // El texto no nombra la especialidad ni las sesiones: lo puede leer otra persona.
  PSYCHOLOGY_CLINIC: {
    serviceWord: 'cita', serviceFem: true, clientWord: 'paciente', professionalWord: 'profesional',
    placeWord: 'el centro', reactivationReason: 'seguimos a tu disposición',
    exampleService: 'Primera consulta',
  },
  // Sin este, un centro de tipo «Otro» recibía plantillas de dentista.
  OTHER: {
    serviceWord: 'cita', serviceFem: true, clientWord: 'cliente', professionalWord: 'profesional',
    placeWord: 'el centro', reactivationReason: 'quizá quieras volver a reservar',
    exampleService: 'Consulta',
  },
};

function vocabFor(shopType: string | null | undefined): NicheVocabulary {
  return NICHE_VOCAB[(shopType ?? 'OTHER') as ShopTypeKey] ?? NICHE_VOCAB.OTHER;
}

/**
 * Texto de reactivación tal como lo recibe el paciente: el mismo cuerpo que la plantilla
 * aprobada, con el nombre ya puesto. Sirve de vista previa y de texto de respaldo.
 */
export function reactivationText(shopName: string, shopType: string | null | undefined, clientName: string): string {
  const v = vocabFor(shopType);
  return `Hola, ${clientName}. Hace tiempo que no te vemos en ${shopName} y ${v.reactivationReason}. Si quieres reservar, respóndenos y te buscamos un horario que te convenga.`;
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

export function buildDefaultTemplates(shopName: string, shopType: ShopTypeKey = 'OTHER'): TemplateBlueprint[] {
  const slug = slugifyShopName(shopName) || 'shop';
  const safeName = shopName.trim() || 'tu centro';
  const v = vocabFor(shopType);
  const el = v.serviceFem ? 'la' : 'el';
  const tu = 'tu';
  const confirmada = v.serviceFem ? 'confirmada' : 'confirmado';
  const cancelada = v.serviceFem ? 'cancelada' : 'cancelado';
  const asignada = v.serviceFem ? 'asignada' : 'asignado';
  const lo = v.serviceFem ? 'la' : 'lo';
  const prof = cap(v.professionalWord);
  const ex = { nombre: 'María Pérez', servicio: v.exampleService, fecha: 'martes 14 de enero', hora: '10:30 a. m.', prof: 'Dra. Gómez' };

  // Reglas de Meta que se respetan aquí: el cuerpo no empieza ni termina con una
  // variable, no hay dos variables seguidas y los ejemplos son realistas (un ejemplo
  // como «Hora» o «Cliente» es motivo frecuente de rechazo).
  return [
    {
      name: `recordatorio_24h_${slug}`, category: 'UTILITY', purpose: 'appointment_reminder_24h',
      bodyText: `Hola, {{1}}. Te recordamos desde ${safeName} que mañana tienes ${tu} ${v.serviceWord} de {{2}} a las {{3}}. Si no puedes venir, respóndenos por aquí y te ayudamos a cambiarla.`,
      variables: { '1': ex.nombre, '2': ex.servicio, '3': ex.hora },
    },
    {
      name: `recordatorio_6h_${slug}`, category: 'UTILITY', purpose: 'appointment_reminder_6h',
      bodyText: `Hola, {{1}}. Hoy tienes ${tu} ${v.serviceWord} de {{2}} en ${safeName} a las {{3}}. Te esperamos.`,
      variables: { '1': ex.nombre, '2': ex.servicio, '3': ex.hora },
    },
    {
      name: `recordatorio_2h_${slug}`, category: 'UTILITY', purpose: 'appointment_reminder_2h',
      bodyText: `Hola, {{1}}. Te esperamos hoy a las {{2}} en ${safeName} para ${tu} ${v.serviceWord}. Si se te complica, avísanos por aquí.`,
      variables: { '1': ex.nombre, '2': ex.hora },
    },
    {
      name: `recordatorio_1h_${slug}`, category: 'UTILITY', purpose: 'appointment_reminder_1h',
      bodyText: `Hola, {{1}}. ${cap(tu)} ${v.serviceWord} en ${safeName} empieza en aproximadamente una hora. Te esperamos.`,
      variables: { '1': ex.nombre },
    },
    {
      name: `confirmacion_cita_${slug}`, category: 'UTILITY', purpose: 'appointment_confirmed',
      bodyText: `Hola, {{1}}. ${cap(tu)} ${v.serviceWord} en ${safeName} queda ${confirmada} para el {{2}} a las {{3}}: {{4}}. Si necesitas cambiarla o tienes alguna pregunta, escríbenos por aquí.`,
      variables: { '1': ex.nombre, '2': ex.fecha, '3': ex.hora, '4': ex.servicio },
    },
    {
      name: `nueva_reserva_admin_${slug}`, category: 'UTILITY', purpose: 'new_booking',
      bodyText: `Nueva reserva en ${safeName}: {{1}} reservó {{2}} para el {{3}} a las {{4}}, ${asignada} a {{5}}. Puedes verla o cambiarla en la agenda de IAEVA.`,
      variables: { '1': ex.nombre, '2': ex.servicio, '3': ex.fecha, '4': ex.hora, '5': ex.prof },
    },
    {
      name: `cancelacion_${slug}`, category: 'UTILITY', purpose: 'cancellation',
      bodyText: `Hola. Te confirmamos desde ${safeName} que ${tu} ${v.serviceWord} de {{1}} del {{2}} a las {{3}} ha quedado ${cancelada}. Si quieres una nueva fecha, respóndenos por aquí.`,
      variables: { '1': ex.servicio, '2': ex.fecha, '3': ex.hora },
    },
    {
      name: `reactivacion_cliente_${slug}`, category: 'MARKETING', purpose: 'reactivation',
      bodyText: `Hola, {{1}}. Hace tiempo que no te vemos en ${safeName} y ${v.reactivationReason}. Si quieres reservar, respóndenos y te buscamos un horario que te convenga.`,
      variables: { '1': ex.nombre },
    },
    {
      // Para retomar desde la bandeja una conversación con más de 24 h sin mensajes del
      // paciente. Sin variables a propósito: un nombre vacío haría fallar el envío.
      name: `seguimiento_conversacion_${slug}`, category: 'UTILITY', purpose: 'conversation_followup',
      bodyText: `Hola. Te escribimos desde ${safeName} para dar seguimiento a tu consulta. Responde a este mensaje cuando puedas y te atendemos por aquí.`,
      variables: {},
    },
    {
      // Llenado de huecos: propone adelantar una cita futura a un hueco que se acaba de
      // liberar. Solo se envía a quien pidió el aviso al reservar.
      name: `adelantar_cita_${slug}`, category: 'UTILITY', purpose: 'slot_advance_offer',
      bodyText: `Hola, {{1}}. En ${safeName} se ha liberado un horario el {{2}} a las {{3}}. Pediste que te avisáramos para adelantar ${tu} ${v.serviceWord}, que ahora es el {{4}}. Responde SÍ para adelantar${lo} o NO para mantener${lo}. Te lo reservamos {{5}} minutos.`,
      variables: { '1': ex.nombre, '2': ex.fecha, '3': ex.hora, '4': 'viernes 24 de enero a las 4:00 p. m.', '5': '30' },
    },
    {
      // Llenado de huecos: ofrece el hueco a quien está en la lista de espera.
      name: `horario_lista_espera_${slug}`, category: 'UTILITY', purpose: 'waitlist_slot_offer',
      bodyText: `Hola, {{1}}. Estás en la lista de espera de ${safeName} y se ha liberado un horario para {{2}} el {{3}} a las {{4}}. Responde SÍ si lo quieres o NO si no te viene bien. Te lo guardamos {{5}} minutos.`,
      variables: { '1': ex.nombre, '2': ex.servicio, '3': ex.fecha, '4': ex.hora, '5': '30' },
    },
    {
      name: `aviso_nueva_cita_${slug}`, category: 'UTILITY', purpose: 'owner_new_booking',
      bodyText: `Nueva reserva en ${safeName}. ${cap(v.clientWord)}: {{1}}. ${cap(v.serviceWord)}: {{2}}. Fecha: {{3}} a las {{4}}. ${prof}: {{5}}. Tienes el detalle en IAEVA.`,
      variables: { '1': ex.nombre, '2': ex.servicio, '3': ex.fecha, '4': ex.hora, '5': ex.prof },
    },
    {
      name: `aviso_cancelacion_${slug}`, category: 'UTILITY', purpose: 'owner_cancellation',
      bodyText: `Cancelación en ${safeName}: {{1}} canceló {{3}} del {{2}}. Ese horario ya está libre en la agenda.`,
      variables: { '1': ex.nombre, '2': `${ex.fecha}, ${ex.hora}`, '3': ex.servicio },
    },
    {
      name: `aviso_cliente_molesto_${slug}`, category: 'UTILITY', purpose: 'owner_sentiment_alert',
      bodyText: `Aviso de ${safeName}: un ${v.clientWord} parece molesto en WhatsApp (número {{1}}). Revisa la conversación en IAEVA y respóndele directamente.`,
      variables: { '1': '+1 809 555 0100' },
    },
    {
      // Riesgo de ausencia: sustituye al recordatorio de 24 h en las citas con riesgo.
      name: `confirmar_cita_${slug}`, category: 'UTILITY', purpose: 'appointment_confirm_request',
      bodyText: `Hola, {{1}}. Mañana tienes ${tu} ${v.serviceWord} de {{2}} en ${safeName} a las {{3}}. ¿Nos confirmas que vienes? Responde SÍ para confirmar, o escríbenos si necesitas cambiar${lo}.`,
      variables: { '1': ex.nombre, '2': ex.servicio, '3': ex.hora },
    },
    {
      // Revisión periódica: solo a pacientes con permiso de marketing (lib/recall).
      name: `revision_periodica_${slug}`, category: 'MARKETING', purpose: 'recall_due',
      bodyText: `Hola, {{1}}. Han pasado {{2}} desde tu última visita de {{3}} en ${safeName} y ya te toca la siguiente. ¿Te buscamos un horario? Respóndenos con el día que te venga mejor. Si no quieres más avisos, responde BAJA.`,
      variables: { '1': ex.nombre, '2': '6 meses', '3': ex.servicio },
    },
    {
      // Los lunes: lo que IAEVA consiguió la semana anterior. Es la cifra que retiene.
      name: `resumen_semanal_${slug}`, category: 'UTILITY', purpose: 'owner_weekly_value',
      bodyText: `Tu semana en ${safeName} con IAEVA: {{1}} citas agendadas por valor de {{2}}, {{3}} de ellas fuera de tu horario, y {{4}} horarios cancelados que se volvieron a ocupar. Tienes el detalle en IAEVA.`,
      variables: { '1': '23', '2': 'RD$ 41,500', '3': '9', '4': '3' },
    },
    {
      // Alta de un miembro del equipo: la manda la clínica a su propio personal.
      name: `invitacion_equipo_${slug}`, category: 'UTILITY', purpose: 'team_invitation',
      bodyText: `Hola, {{1}}. Te invitaron a unirte al equipo de ${safeName} en IAEVA. Abre este enlace para crear tu acceso: {{2}} El enlace caduca en 72 horas.`,
      variables: { '1': 'Carlos', '2': 'https://app.iaeva.com/invitacion/Xb7kQ2mN9pLr4tVw' },
    },
    {
      name: `resumen_manana_${slug}`, category: 'UTILITY', purpose: 'owner_morning_digest',
      bodyText: `Buenos días. Hoy en ${safeName} hay {{1}} citas confirmadas. La primera es a las {{2}} y la última a las {{3}}. Que tengas un buen día.`,
      variables: { '1': '12', '2': '8:00 a. m.', '3': '5:30 p. m.' },
    },
    {
      // Código de la reserva online. Categoría AUTHENTICATION: Meta impone el texto
      // («*123456* es tu código de verificación.»); este cuerpo es solo referencia local.
      name: `codigo_reserva_${slug}`, category: 'AUTHENTICATION', purpose: 'booking_otp',
      bodyText: '*{{1}}* es tu código de verificación.',
      variables: { '1': '123456' },
    },
    {
      name: `resumen_noche_${slug}`, category: 'UTILITY', purpose: 'owner_evening_digest',
      bodyText: `Cierre del día en ${safeName}: {{1}} de {{2}} citas atendidas, {{3}} ausencias sin aviso y {{4}} ${v.clientWord}s nuevos. Hoy se cobraron {{5}} en total. Buen trabajo.`,
      variables: { '1': '10', '2': '12', '3': '1', '4': '2', '5': 'RD$ 18,500' },
    },
  ];
}

/**
 * Static list kept for backward compat (used by length checks).
 * The actual templates seeded per-shop are generated by buildDefaultTemplates().
 */
export const DEFAULT_TEMPLATES = buildDefaultTemplates('default');

// Re-export PURPOSE_LABELS for backward compatibility
export { PURPOSE_LABELS } from './template-constants';

/**
 * Seed all default templates for a shop.
 * Idempotent — skips templates that already exist for the given purpose.
 * Un borrador que nunca llegó a Meta (sin metaTemplateId) se actualiza al texto vigente:
 * nadie lo ha aprobado todavía, así que no hay nada que preservar.
 */
export async function seedDefaultTemplates(shopId: string): Promise<{
  created: number;
  skipped: number;
  registered: number;
  errors: string[];
}> {
  const result = { created: 0, skipped: 0, registered: 0, errors: [] as string[] };

  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: {
      id: true,
      name: true,
      shopType: true,
      whatsappProvider: true,
      metaAccessToken: true,
      metaBusinessAccountId: true,
      wabaId: true,
    },
  });
  // DEF-007: token cifrado en reposo.
  const shopPlain = shop ? decryptShopSecrets(shop) : null;

  const provider = shop?.whatsappProvider || 'META';
  const templates = buildDefaultTemplates(
    shop?.name || 'tu negocio',
    (shop?.shopType as ShopTypeKey) ?? 'DENTAL_CLINIC',
  );

  const existing = await db.whatsAppTemplate.findMany({
    where: { shopId },
    select: { id: true, purpose: true, status: true, metaTemplateId: true, bodyText: true },
  });
  const byPurpose = new Map(existing.map(t => [t.purpose, t]));

  for (const tmpl of templates) {
    const prev = byPurpose.get(tmpl.purpose);
    if (prev) {
      if (prev.status === 'DRAFT' && !prev.metaTemplateId && prev.bodyText !== tmpl.bodyText) {
        await db.whatsAppTemplate.update({
          where: { id: prev.id },
          data: { bodyText: tmpl.bodyText, variables: tmpl.variables, category: tmpl.category },
        }).catch((err: any) => result.errors.push(`${tmpl.purpose}: ${err.message}`));
      }
      result.skipped++;
      continue;
    }

    try {
      await db.whatsAppTemplate.create({
        data: {
          shopId,
          name: tmpl.name,
          language: 'es',
          category: tmpl.category,
          bodyText: tmpl.bodyText,
          variables: tmpl.variables,
          provider,
          status: 'DRAFT',
          purpose: tmpl.purpose,
        },
      });
      result.created++;
    } catch (err: any) {
      console.error(`[Template Seeder] Error creating ${tmpl.purpose}:`, err.message);
      result.errors.push(`${tmpl.purpose}: ${err.message}`);
    }
  }

  // Register pending DRAFTs with Meta (only when shop is on META and has credentials)
  if (provider === 'META' && shopPlain?.metaAccessToken && (shopPlain.metaBusinessAccountId || shopPlain.wabaId)) {
    try {
      const { registerPendingMetaTemplates } = await import('./template-manager');
      const reg = await registerPendingMetaTemplates(shopId);
      result.registered = reg.registered;
      result.errors.push(...reg.errors);
    } catch (err: any) {
      console.error('[Template Seeder] Meta registration failed:', err.message);
      result.errors.push(`meta_register: ${err.message}`);
    }
  }

  console.log(`[Template Seeder] Shop ${shopId}: created=${result.created}, skipped=${result.skipped}, registered=${result.registered}, errors=${result.errors.length}`);
  return result;
}
