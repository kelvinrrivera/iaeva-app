/**
 * Ciclo de envío del motor. Reserva cada email en base (índice único por clínica y paso)
 * antes de enviarlo: si el cron se solapa, el segundo ciclo no consigue la reserva y no
 * envía. Respeta calentamiento, pausas automáticas, tope de gasto y lista de bajas.
 */

import { composeEmail } from './compose';
import {
  budgetExhausted, dailySendCap, isColdEmailCountry, isSuppressed, nextSendAt, shouldAutoPause,
  type SuppressionSets,
} from './policy';
import { pickVariant, type VariantStats } from './variants';

export type DueClinic = {
  id: string; name: string; country: string; city: string; category: string;
  email: string | null; webDomain: string | null;
  hasWhatsappLink: boolean; hasOnlineBooking: boolean; rating: number | null; reviewCount: number | null;
  sequenceStep: number; variantId: string | null;
};

export type Variant = VariantStats & { key: string; angle: string; subjectTemplate: string };

export type OutgoingEmail = { clinicId: string; to: string; subject: string; text: string; headers: Record<string, string> };

export type SendDeps = {
  enabledCountries: readonly string[];
  budgetUsd: number;
  /** Tope diario fijado en el panel; el calentamiento nunca lo supera. */
  dailyCapMax: number;
  /** Rebotes o quejas por encima del umbral: el motor pasa a «En pausa» hasta que alguien lo reanude. */
  onAutoPause: (reason: 'bounces' | 'complaints', stats: { sent: number; bounced: number; complained: number }) => Promise<void>;
  startedAt: Date;
  monthSpend: (now: Date) => Promise<number>;
  last24h: (now: Date) => Promise<{ sent: number; bounced: number; complained: number }>;
  sentToday: (now: Date) => Promise<number>;
  due: (now: Date, limit: number) => Promise<DueClinic[]>;
  suppression: () => Promise<SuppressionSets>;
  variants: () => Promise<Variant[]>;
  /** Crea el mensaje RESERVED; `null` si ese paso ya estaba reservado (otro ciclo). */
  reserve: (clinicId: string, step: number, variantId: string) => Promise<string | null>;
  send: (email: OutgoingEmail) => Promise<{ id: string }>;
  markSent: (messageId: string, r: { resendId: string; clinic: DueClinic; step: number; variantId: string; subject: string; text: string; nextSendAt: Date | null; now: Date }) => Promise<void>;
  /** Deja el mensaje en FAILED y aplaza la clínica a `retryAt` (la implementación limita los intentos). */
  markFailed: (messageId: string, f: { error: string; clinic: DueClinic; retryAt: Date }) => Promise<void>;
  markSuppressed: (clinic: DueClinic) => Promise<void>;
  llm: (prompt: string) => Promise<string>;
  signupUrl: string;
  unsubscribeUrl: (clinicId: string) => string;
  rand: () => number;
};

const RETRY_MS = 2 * 3_600_000;

export type SendResult = { sent: number; failed: number; paused?: 'bounces' | 'complaints' | 'budget' };

export async function runSendCycle(now: Date, deps: SendDeps): Promise<SendResult> {
  if (budgetExhausted(await deps.monthSpend(now), deps.budgetUsd)) return { sent: 0, failed: 0, paused: 'budget' };
  const stats = await deps.last24h(now);
  const health = shouldAutoPause(stats);
  if (health.pause && health.reason) {
    await deps.onAutoPause(health.reason, stats);
    return { sent: 0, failed: 0, paused: health.reason };
  }

  const days = (now.getTime() - deps.startedAt.getTime()) / 86_400_000;
  const room = Math.min(dailySendCap(days), deps.dailyCapMax) - (await deps.sentToday(now));
  if (room <= 0) return { sent: 0, failed: 0 };

  const [clinics, suppression, variants] = await Promise.all([deps.due(now, room), deps.suppression(), deps.variants()]);
  if (variants.length === 0 || clinics.length === 0) return { sent: 0, failed: 0 };
  // Un fallo de configuración (secreto de baja ausente) para el ciclo entero y se ve en el cron,
  // en vez de fallar clínica a clínica sin que nadie se entere.
  deps.unsubscribeUrl(clinics[0].id);

  let sent = 0;
  let failed = 0;
  for (const clinic of clinics) {
    if (sent >= room) break;
    if (!clinic.email) continue;
    if (isSuppressed(clinic, suppression)) {
      await deps.markSuppressed(clinic);
      continue;
    }
    if (!isColdEmailCountry(clinic.country, deps.enabledCountries)) continue;

    const step = clinic.sequenceStep + 1;
    if (step > 3) continue;
    const variant = variants.find((v) => v.id === clinic.variantId) ?? variants.find((v) => v.id === pickVariant(variants, deps.rand))!;
    const messageId = await deps.reserve(clinic.id, step, variant.id);
    if (!messageId) continue;

    try {
      const unsubscribeUrl = deps.unsubscribeUrl(clinic.id);
      const { subject, text } = await composeEmail(
        { clinic, step: step as 1 | 2 | 3, variant, signupUrl: deps.signupUrl, unsubscribeUrl },
        deps.llm,
      );
      const { id } = await deps.send({
        clinicId: clinic.id,
        to: clinic.email,
        subject,
        text,
        headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      });
      await deps.markSent(messageId, { resendId: id, clinic, step, variantId: variant.id, subject, text, nextSendAt: nextSendAt(step, now), now });
      sent++;
    } catch (err) {
      await deps.markFailed(messageId, { error: err instanceof Error ? err.message : String(err), clinic, retryAt: new Date(now.getTime() + RETRY_MS) });
      failed++;
    }
  }
  return { sent, failed };
}
