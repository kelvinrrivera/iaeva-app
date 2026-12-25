/**
 * Catálogo de planes: fuente única de precios, límites y qué incluye cada uno.
 *
 * Lo leen la página de planes, la facturación, el alta, la guía, los términos, Stripe y
 * los límites del servidor. Antes cada sitio tenía su copia y no coincidían: los términos
 * hablaban de un plan gratuito que no existe y de 1.000 mensajes en todos los planes.
 *
 * Sin Stripe ni Prisma: se importa desde componentes de cliente.
 *
 * ## Precios (USD/mes, revisados 2026-12)
 *
 * Referencia de mercado en Latinoamérica:
 *   - Agenda sin asistente: 9–29 USD por profesional (AgendaPro, Dentalink Esencial).
 *   - Asistente de IA por WhatsApp para clínicas: 50 USD el de Dentalink (1 profesional,
 *     80 conversaciones), 89–249 USD Dentiqa, ~165 USD BotHoy.
 * IAEVA es asistente + agenda + sala de espera + fichas, sin historia clínica. Se coloca
 * en la parte baja de los asistentes de IA, no al precio de una agenda. La oferta de
 * fundadores (50 % de por vida, primeras 25 clínicas) deja el precio de entrada en
 * 19,50 USD.
 *
 * Los mensajes de WhatsApp los factura Meta a la cuenta de la clínica (IAEVA es Tech
 * Provider). El límite de mensajes protege el coste de IA y frena abusos; no es reventa
 * de mensajes.
 */

export type PlanId = 'SOLO' | 'TEAM' | 'BUSINESS';

export interface PlanCatalogEntry {
  id: PlanId;
  /** Nombre que ve la clínica. El id interno no cambia: lo usan Stripe y la base de datos. */
  name: string;
  usd: number;
  tagline: string;
  maxProfessionals: number;
  maxWhatsAppMessages: number;
  multiLocation: boolean;
  /** Lo que se enseña en la tarjeta del plan. Solo funciones que existen. */
  features: string[];
  popular?: boolean;
}

export const PLAN_CATALOG: Record<PlanId, PlanCatalogEntry> = {
  SOLO: {
    id: 'SOLO',
    name: 'Consulta',
    usd: 39,
    tagline: 'Para quien atiende solo',
    maxProfessionals: 1,
    maxWhatsAppMessages: 1500,
    multiLocation: false,
    features: [
      '1 profesional, con acceso para recepción',
      'Asistente de WhatsApp 24/7 que agenda, cambia y cancela citas',
      'Confirmaciones y recordatorios automáticos',
      'Agenda, sala de espera y pantalla de turnos',
      'Fichas, reactivación de pacientes y finanzas',
      'Hasta 1.500 mensajes al mes',
    ],
  },
  TEAM: {
    id: 'TEAM',
    name: 'Clínica',
    usd: 79,
    tagline: 'Para clínicas con varios profesionales',
    maxProfessionals: 5,
    maxWhatsAppMessages: 5000,
    multiLocation: false,
    popular: true,
    features: [
      'Hasta 5 profesionales, cada uno con su agenda',
      'Todo lo del plan Consulta',
      'Bonos y paquetes de sesiones',
      'Equipo con roles y rendimiento por profesional',
      'Hasta 5.000 mensajes al mes',
      'Soporte prioritario por WhatsApp',
    ],
  },
  BUSINESS: {
    id: 'BUSINESS',
    name: 'Centro',
    usd: 149,
    tagline: 'Para centros grandes o con varias sedes',
    maxProfessionals: Infinity,
    maxWhatsAppMessages: 15000,
    multiLocation: true,
    features: [
      'Profesionales ilimitados',
      'Todo lo del plan Clínica',
      'Varias sedes',
      'Configuración inicial hecha por nuestro equipo',
      'Hasta 15.000 mensajes al mes',
      'Soporte directo con el equipo de IAEVA',
    ],
  },
};

export const PLAN_IDS: readonly PlanId[] = ['SOLO', 'TEAM', 'BUSINESS'] as const;

/**
 * Días de prueba de una clínica nueva. Fuente única: la landing, el alta y Stripe la leen
 * de aquí, para que no prometan unos días y cobren a otros.
 *
 * 14 días con tarjeta y cobro automático al terminar (decisión de K. Rivera, 2026-12-16).
 * Antes eran 7 sin tarjeta.
 */
export const TRIAL_DAYS = 14;

/** Oferta de fundadores: primeras N clínicas, descuento de por vida. */
export const FOUNDER_PROGRAM = {
  totalSlots: 25,
  discountPct: 50,
} as const;

export function planName(id: string | null | undefined): string {
  return PLAN_CATALOG[id as PlanId]?.name ?? (id ?? '');
}

/** Formato de los límites para textos: «1.500», «ilimitados». */
export function formatLimit(n: number): string {
  return Number.isFinite(n) ? n.toLocaleString('es-DO').replace(/,/g, '.') : 'ilimitados';
}
