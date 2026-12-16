/**
 * Emails de activación de la prueba. Cada clínica recibe cada paso una vez, cuando toca:
 * bienvenida, conectar WhatsApp, añadir servicios, primera cita de la IA y el aviso de
 * renovación (obligatorio en una prueba con cobro automático).
 */

export type ActivationStep = 'welcome' | 'connect_whatsapp' | 'add_services' | 'first_booking' | 'renewal_notice';
export const ACTIVATION_STEPS: readonly ActivationStep[] = ['welcome', 'connect_whatsapp', 'add_services', 'first_booking', 'renewal_notice'];

const H = 3_600_000;

export type ActivationState = {
  trialStartedAt: Date;
  trialEnd: Date | null;
  whatsappEnabled: boolean;
  serviceCount: number;
  aiBookings: number;
  sent: ReadonlySet<ActivationStep>;
};

export function nextActivationStep(s: ActivationState, now: Date): ActivationStep | null {
  if (!s.trialEnd || now >= s.trialEnd) return null;
  const left = s.trialEnd.getTime() - now.getTime();
  const age = now.getTime() - s.trialStartedAt.getTime();
  const due = (step: ActivationStep) => !s.sent.has(step);

  // El aviso de renovación gana a todo: es el único que la ley exige.
  if (due('renewal_notice') && left <= 48 * H && left >= 24 * H) return 'renewal_notice';
  // La bienvenida solo tiene sentido en los primeros dos días.
  if (due('welcome') && age < 48 * H) return 'welcome';
  if (due('first_booking') && s.aiBookings > 0) return 'first_booking';
  if (age >= 24 * H) {
    if (due('connect_whatsapp') && !s.whatsappEnabled) return 'connect_whatsapp';
    if (due('add_services') && s.serviceCount === 0) return 'add_services';
  }
  return null;
}

/** Solo una prueba viva y que no se va a cancelar recibe estos emails (sobre todo «se te cobrará»). */
export function trialEmailsAllowed(sub: { status: string; cancel_at_period_end: boolean; cancel_at?: number | null }): boolean {
  return sub.status === 'trialing' && !sub.cancel_at_period_end && !sub.cancel_at;
}
