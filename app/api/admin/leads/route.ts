/** POST /api/admin/leads: cambios sobre un lead de la demo. Solo propietario (404 si no). */
import { NextRequest, NextResponse } from 'next/server';
import { withOwnerAuth } from '@/lib/admin-auth';
import { prisma } from '@/lib/db';
import { leadActionSchema, runLeadAction } from '@/lib/leads/admin';

export const POST = withOwnerAuth(async (_admin, req: NextRequest) => {
  const parsed = leadActionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: 'Revisa los datos.' }, { status: 400 });
  const r = await runLeadAction(prisma, parsed.data);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false, error: r.error }, { status: r.status });
});
