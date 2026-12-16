/** La página de alta avisa del clic en el enlace de la prueba: la secuencia de esa clínica se para. */
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { stopSequenceOnClick } from '@/lib/prospecting/attribution';

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { ref?: string };
  await stopSequenceOnClick(prisma, body.ref).catch(() => false);
  return NextResponse.json({ ok: true });
}
