/**
 * Baja de un clic del motor de prospección. GET desde el enlace del email; POST desde el
 * botón «Cancelar suscripción» del cliente de correo (List-Unsubscribe-Post, RFC 8058).
 */

import { NextRequest, NextResponse } from 'next/server';
import { suppressClinic } from '@/lib/prospecting/suppression';
import { verifyUnsubscribe } from '@/lib/prospecting/unsubscribe-token';

async function handle(request: NextRequest): Promise<boolean> {
  const id = verifyUnsubscribe(request.nextUrl.searchParams.get('t') ?? '');
  return id ? suppressClinic(id, 'baja') : false;
}

export async function GET(request: NextRequest) {
  const ok = await handle(request);
  const text = ok
    ? 'Listo: no volverás a recibir emails de IAEVA en esta dirección ni en ninguna de tu clínica.'
    : 'Este enlace de baja no es válido. Si quieres que no te escribamos más, responde «baja» a cualquiera de nuestros emails.';
  return new NextResponse(text, { status: ok ? 200 : 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

export async function POST(request: NextRequest) {
  const ok = await handle(request);
  return NextResponse.json({ ok }, { status: ok ? 200 : 400 });
}
