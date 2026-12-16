/** Rebotes y quejas que avisa Resend: se registran y alimentan la lista de bajas. */

export type ResendEvent = { type: string; data: { email_id?: string } };

export type ResendEventDeps = {
  markStatus: (resendId: string, status: 'BOUNCED' | 'COMPLAINED') => Promise<{ clinicId: string; email: string | null; webDomain: string | null } | null>;
  suppress: (kind: 'EMAIL' | 'EMAIL_DOMAIN' | 'WEB_DOMAIN', value: string, reason: string) => Promise<void>;
  setClinicSuppressed: (clinicId: string) => Promise<void>;
};

export async function applyResendEvent(event: ResendEvent, deps: ResendEventDeps): Promise<void> {
  const status = event.type === 'email.bounced' ? 'BOUNCED' : event.type === 'email.complained' ? 'COMPLAINED' : null;
  const id = event.data?.email_id;
  if (!status || !id) return;
  const hit = await deps.markStatus(id, status);
  if (!hit) return;
  const reason = status === 'BOUNCED' ? 'rebote' : 'queja';
  if (hit.email) await deps.suppress('EMAIL', hit.email, reason);
  if (status === 'COMPLAINED') {
    const emailDomain = hit.email?.split('@')[1];
    if (emailDomain) await deps.suppress('EMAIL_DOMAIN', emailDomain, reason);
    if (hit.webDomain) await deps.suppress('WEB_DOMAIN', hit.webDomain, reason);
  }
  await deps.setClinicSuppressed(hit.clinicId);
}
