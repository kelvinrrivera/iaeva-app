import { LEADS_TIME_ZONE, STAGE_LABEL, type Attention, type LeadStage } from '@/lib/leads/demo-lead';
import { formatPhoneDisplay } from '@/lib/phone';

export const fechaHora = (d: Date) =>
  new Intl.DateTimeFormat('es-ES', { timeZone: LEADS_TIME_ZONE, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
/** Un día guardado sin hora. */
export const dia = (d: Date) => new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(d);

export const leadTitle = (l: { clinicName: string | null; contactName: string | null; phone: string }) =>
  l.clinicName || l.contactName || formatPhoneDisplay(l.phone);

const STAGE_STYLE: Record<LeadStage, string> = {
  CONTACT: 'bg-gray-100 text-gray-700',
  BOOKED: 'bg-sky-100 text-sky-800',
  DONE: 'bg-violet-100 text-violet-800',
  TRIAL: 'bg-amber-100 text-amber-900',
  WON: 'bg-emerald-100 text-emerald-800',
  LOST: 'bg-gray-100 text-gray-500',
};
const tag = 'inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold';

export function StageTag({ stage }: { stage: string }) {
  const s = stage as LeadStage;
  return <span className={`${tag} ${STAGE_STYLE[s] ?? STAGE_STYLE.CONTACT}`}>{STAGE_LABEL[s] ?? stage}</span>;
}

export function AttentionTag({ why, children }: { why: Attention; children: React.ReactNode }) {
  const tone = why === 'overdue' || why === 'demo_cancelled' ? 'bg-red-50 text-red-800' : why === 'no_next_step' ? 'bg-gray-100 text-gray-700' : 'bg-amber-50 text-amber-900';
  return <span className={`${tag} ${tone}`}>{children}</span>;
}
