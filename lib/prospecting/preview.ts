/** Vista previa: compone los próximos emails de la cola sin enviarlos (no reserva ni escribe nada). */
import { composeEmail } from './compose';
import type { ControlState } from './control-store';
import { realSendDeps } from './send-deps';

export type EmailPreview = { to: string | null; clinic: string; country: string; variant: string; subject: string; text: string };

export async function previewEmails(control: ControlState, now: Date, limit = 5): Promise<EmailPreview[]> {
  const deps = await realSendDeps(control);
  const [clinics, variants] = await Promise.all([deps.due(now, limit), deps.variants()]);
  if (variants.length === 0) return [];
  const out: EmailPreview[] = [];
  for (const [i, clinic] of clinics.entries()) {
    const variant = variants.find((v) => v.id === clinic.variantId) ?? variants[i % variants.length];
    const step = Math.min(clinic.sequenceStep + 1, 3) as 1 | 2 | 3;
    const email = await composeEmail(
      { clinic, step, variant, signupUrl: deps.signupUrl, unsubscribeUrl: deps.unsubscribeUrl(clinic.id) },
      deps.llm,
    );
    out.push({ to: clinic.email, clinic: clinic.name, country: clinic.country, variant: variant.key, ...email });
  }
  return out;
}
