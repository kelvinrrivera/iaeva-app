/** Webhook de Resend: rebotes y quejas de los emails del motor (firma Svix). */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { applyResendEvent, type ResendEvent } from '@/lib/prospecting/resend-events';
import { suppress } from '@/lib/prospecting/suppression';
import { verifySvix } from '@/lib/prospecting/svix';

export async function POST(request: NextRequest) {
  const body = await request.text();
  const ok = verifySvix(
    body,
    { id: request.headers.get('svix-id'), timestamp: request.headers.get('svix-timestamp'), signature: request.headers.get('svix-signature') },
    process.env.RESEND_WEBHOOK_SECRET ?? '',
  );
  if (!ok) return NextResponse.json({ error: 'invalid_signature' }, { status: 401 });

  await applyResendEvent(JSON.parse(body) as ResendEvent, {
    markStatus: async (resendId, status) => {
      const m = await prisma.prospectMessage.findUnique({ where: { resendId }, select: { id: true, clinicId: true } });
      if (!m) return null;
      await prisma.prospectMessage.update({ where: { id: m.id }, data: { status } });
      const c = await prisma.prospectClinic.findUnique({ where: { id: m.clinicId }, select: { email: true, webDomain: true } });
      return { clinicId: m.clinicId, email: c?.email ?? null, webDomain: c?.webDomain ?? null };
    },
    suppress,
    setClinicSuppressed: async (clinicId) => {
      await prisma.prospectClinic.update({ where: { id: clinicId }, data: { status: 'SUPPRESSED', nextSendAt: null } });
    },
  });
  return NextResponse.json({ ok: true });
}
