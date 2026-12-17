/**
 * Lista «Configura tu IAEVA» de la portada (E2E-L2).
 *
 * Devuelve `null` mientras falten datos: antes la lista se pintaba durante la carga y
 * mostraba 0/5 a clínicas que ya lo tenían todo configurado.
 */
type Stats = { error?: unknown; servicesCount?: number; hoursConfigured?: boolean; chatbotEverUsed?: boolean } | null | undefined;
type Shop = { error?: unknown; shopType?: string | null; whatsappEnabled?: boolean | null } | null | undefined;

export interface ChecklistStep { label: string; done: boolean; href: string }

export function onboardingChecklist(stats: Stats, shop: Shop): { steps: ChecklistStep[]; completed: number; allDone: boolean } | null {
  if (!stats || !shop || stats.error || shop.error) return null;
  const steps: ChecklistStep[] = [
    { label: 'Tipo de negocio seleccionado', done: !!shop.shopType, href: '/onboarding' },
    { label: 'Agrega tus servicios', done: (stats.servicesCount ?? 0) > 0, href: '/dashboard/services' },
    { label: 'Configura tu horario', done: stats.hoursConfigured === true, href: '/dashboard/settings' },
    { label: 'Conecta WhatsApp', done: shop.whatsappEnabled === true, href: '/dashboard/settings#whatsapp' },
    { label: 'Prueba el chatbot', done: stats.chatbotEverUsed === true, href: '/dashboard/chatbot?tab=probar' },
  ];
  const completed = steps.filter((s) => s.done).length;
  return { steps, completed, allDone: completed === steps.length };
}
