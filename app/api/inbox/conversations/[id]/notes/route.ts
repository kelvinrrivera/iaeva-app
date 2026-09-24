/**
 * Notas internas (T48).
 *
 *   GET  /api/inbox/conversations/[id]/notes
 *   POST /api/inbox/conversations/[id]/notes
 *
 * Ruta **separada** de `reply`, a propósito. Si notas y mensajes compartieran endpoint,
 * un campo mal puesto en el cuerpo mandaría al paciente algo escrito para el equipo.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { canAccessNotes } from '@/lib/inbox/permissions';
import { listNotes } from '@/lib/inbox/queries';
import { addNote } from '@/lib/inbox/commands';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id } = await params;

    const access = await canAccessNotes(
      prisma, { id: user.id, shopId: user.shopId, role: user.role }, id,
    );
    if (!access.allowed) {
      return NextResponse.json({ error: access.code, detail: access.detail }, { status: 403 });
    }

    return NextResponse.json({
      notes: await listNotes(prisma, { shopId: access.shopId }, id),
    });
  }, request);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAuth(async (user: AuthenticatedUser) => {
    const { id } = await params;

    const access = await canAccessNotes(
      prisma, { id: user.id, shopId: user.shopId, role: user.role }, id,
    );
    if (!access.allowed) {
      return NextResponse.json({ error: access.code, detail: access.detail }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body.body !== 'string') {
      return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400 });
    }

    const result = await addNote(
      prisma,
      { shopId: access.shopId, actorId: user.id },
      id,
      body.body,
      Array.isArray(body.mentions) ? body.mentions.filter((m: unknown) => typeof m === 'string') : [],
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.code, detail: result.detail }, { status: 400 });
    }

    return NextResponse.json(result);
  }, request);
}
