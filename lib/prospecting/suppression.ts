/** Lista de bajas: gana sobre todo lo demás y se aplica por email, dominio del email y web. */
import { prisma } from '@/lib/db';
import type { SuppressionSets } from './policy';

export async function loadSuppression(): Promise<SuppressionSets> {
  const rows = await prisma.prospectSuppression.findMany({ select: { kind: true, value: true } });
  const sets: SuppressionSets = { emails: new Set(), emailDomains: new Set(), webDomains: new Set() };
  for (const r of rows) {
    if (r.kind === 'EMAIL') sets.emails.add(r.value);
    else if (r.kind === 'EMAIL_DOMAIN') sets.emailDomains.add(r.value);
    else sets.webDomains.add(r.value);
  }
  return sets;
}

/** Dominios de correo gratuito: bloquearlos enteros cortaría a miles de clínicas ajenas. */
const FREE_MAIL = /^(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|aol|proton(mail)?|msn|yandex)\./i;

export type SuppressionKind = 'EMAIL' | 'EMAIL_DOMAIN' | 'WEB_DOMAIN';

export async function suppress(kind: SuppressionKind, value: string, reason: string): Promise<void> {
  const v = value.trim().toLowerCase();
  if (!v || (kind !== 'EMAIL' && FREE_MAIL.test(v))) return;
  await prisma.prospectSuppression.upsert({
    where: { kind_value: { kind, value: v } },
    create: { kind, value: v, reason },
    update: {},
  });
}

/** Baja completa de una clínica: su email, el dominio del email y su web. Detiene la secuencia. */
export async function suppressClinic(clinicId: string, reason: string): Promise<boolean> {
  const c = await prisma.prospectClinic.findUnique({ where: { id: clinicId }, select: { email: true, webDomain: true } });
  if (!c) return false;
  if (c.email) {
    await suppress('EMAIL', c.email, reason);
    await suppress('EMAIL_DOMAIN', c.email.split('@')[1] ?? '', reason);
  }
  if (c.webDomain) await suppress('WEB_DOMAIN', c.webDomain, reason);
  await prisma.prospectClinic.update({ where: { id: clinicId }, data: { status: 'SUPPRESSED', nextSendAt: null } });
  return true;
}
