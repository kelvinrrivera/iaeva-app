/**
 * Acciones del panel /admin/prospeccion. Solo propietario (withOwnerAuth → 404 si no).
 *
 *   POST /api/admin/prospecting  { action: 'setMode' | 'updateSettings' | 'suppressClinic' |
 *                                  'requeueClinic' | 'addSuppression' | 'removeSuppression' |
 *                                  'discoverNow' | 'preview', ... }
 */

import { NextRequest, NextResponse } from 'next/server';
import { withOwnerAuth } from '@/lib/admin-auth';
import { prisma } from '@/lib/db';
import { parseAdminAction } from '@/lib/prospecting/control';
import { getControl, logEvent, setMode, updateSettings } from '@/lib/prospecting/control-store';
import { previewEmails } from '@/lib/prospecting/preview';
import { runDiscovery } from '@/lib/prospecting/run-discovery';
import { suppress, suppressClinic } from '@/lib/prospecting/suppression';

export const maxDuration = 300;

export const POST = withOwnerAuth(async (admin, req: NextRequest) => {
  const parsed = parseAdminAction(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const a = parsed.value;
  const actor = admin.email;

  switch (a.action) {
    case 'setMode':
      await setMode(a.mode, actor, a.reason);
      return NextResponse.json({ ok: true });

    case 'updateSettings':
      await updateSettings(a.settings, actor);
      return NextResponse.json({ ok: true });

    case 'suppressClinic': {
      const done = await suppressClinic(a.clinicId, `manual: ${actor}`);
      if (done) await logEvent('clinic', `Baja manual de la clínica ${a.clinicId}`, actor);
      return NextResponse.json({ ok: done }, { status: done ? 200 : 404 });
    }

    case 'requeueClinic': {
      // Vuelve a la cola solo lo que se puede contactar: con email, sin baja y con pasos pendientes.
      const c = await prisma.prospectClinic.findUnique({ where: { id: a.clinicId }, select: { email: true, status: true, sequenceStep: true } });
      if (!c) return NextResponse.json({ ok: false, error: 'no existe' }, { status: 404 });
      if (c.status === 'SUPPRESSED' || !c.email || c.sequenceStep >= 3) {
        return NextResponse.json({ ok: false, error: 'esta clínica no se puede volver a contactar' }, { status: 409 });
      }
      await prisma.prospectClinic.update({
        where: { id: a.clinicId },
        data: { status: c.sequenceStep > 0 ? 'IN_SEQUENCE' : 'QUEUED', nextSendAt: new Date() },
      });
      await logEvent('clinic', `Clínica ${a.clinicId} devuelta a la cola`, actor);
      return NextResponse.json({ ok: true });
    }

    case 'addSuppression':
      await suppress(a.kind, a.value, `manual: ${actor}`);
      await logEvent('suppression', `Baja manual ${a.kind} ${a.value}`, actor);
      return NextResponse.json({ ok: true });

    case 'removeSuppression': {
      const row = await prisma.prospectSuppression.findUnique({ where: { id: a.id } });
      if (!row) return NextResponse.json({ ok: false, error: 'no existe' }, { status: 404 });
      // Las bajas pedidas por la propia clínica (enlace, respuesta, queja) no se quitan desde aquí.
      if (!row.reason?.startsWith('manual')) {
        return NextResponse.json({ ok: false, error: 'esta baja la pidió la clínica y no se puede quitar' }, { status: 409 });
      }
      await prisma.prospectSuppression.delete({ where: { id: a.id } });
      await logEvent('suppression', `Quitada baja manual ${row.kind} ${row.value}`, actor);
      return NextResponse.json({ ok: true });
    }

    case 'discoverNow': {
      const control = await getControl();
      if (control.mode === 'OFF') return NextResponse.json({ ok: false, error: 'el motor está apagado' }, { status: 409 });
      await logEvent('discover', 'Búsqueda de clínicas lanzada a mano', actor);
      return NextResponse.json(await runDiscovery(control));
    }

    case 'preview':
      return NextResponse.json({ ok: true, previews: await previewEmails(await getControl(), new Date()) });
  }
});
