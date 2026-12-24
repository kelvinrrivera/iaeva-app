/**
 * GET /api/cron/whatsapp-health
 *
 * Cada hora, por cada clínica con WhatsApp activo o pendiente de reconectar: chequeo,
 * reparación de lo recuperable, registro de incidentes y aviso a la propietaria.
 *
 * ## Qué se corrigió aquí (T43)
 *
 * **Avisaba en cada ciclo.** La cabecera decía «notify owner if new critical or warning vs
 * last check», pero no se comparaba con nada: una clínica sin método de pago recibía un
 * WhatsApp cada hora, indefinidamente. Un aviso que llega cada hora deja de leerse, y
 * cuando llega el que sí importa ya nadie lo mira. Ahora el aviso sale **cuando el
 * incidente se abre**, no mientras siga abierto.
 *
 * **El fallo del chequeo no se registraba.** Un `catch` escribía en consola y el ciclo
 * seguía como si la clínica estuviera bien. Ahora abre un incidente con su causa, que para
 * un corte de red es `transport_down` y no «tu token es inválido».
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { db } from '@/lib/database';
import { runHealthCheck } from '@/lib/whatsapp/health-check';
import { autoRepair } from '@/lib/whatsapp/auto-repair';
import { sendWhatsAppMessage } from '@/lib/whatsapp/sender';
import { syncPendingMetaTemplates } from '@/lib/whatsapp/template-manager';
import {
  openIncident,
  resolveAbsentIncidents,
  causesFromHealthCheck,
  causeFromError,
} from '@/lib/whatsapp/connection-health';

function verifyCronSecret(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return false;
  const authHeader = request.headers.get('authorization');
  if (!authHeader) return false;
  const expected = `Bearer ${cronSecret}`;
  if (authHeader.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected));
}

export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const shops = await db.shop.findMany({
    where: {
      OR: [{ whatsappEnabled: true }, { needsReconnect: true }],
      metaPhoneNumberId: { not: null },
    },
    select: {
      id: true, name: true, ownerNotificationPhone: true,
      coexistenceMode: true, whatsappReadyAt: true, metaPhoneNumberId: true,
    },
  });

  let processed = 0, repaired = 0, transitioned = 0, notified = 0, failed = 0;

  for (const shop of shops) {
    try {
      await syncPendingMetaTemplates(shop.id).catch((e) =>
        console.error(`[cron whatsapp-health] plantillas de ${shop.id}:`, e?.message));

      const health = await runHealthCheck(shop.id);

      if (health.recoverable.length > 0) {
        const repairResults = await autoRepair(shop.id, health.recoverable);
        if (repairResults.some(r => r.autoRepairResult === 'repaired')) {
          repaired++;
        }
      }

      const onlyPending =
        health.critical.length === 1 && health.critical[0].code === 'PHONE_PENDING';

      // Transition PENDING → CONNECTED
      if (shop.whatsappReadyAt === null && health.ready) {
        await db.shop.update({
          where: { id: shop.id },
          data: {
            whatsappReadyAt: new Date(),
            whatsappEnabled: true,
            needsReconnect: false,
          },
        });
        transitioned++;
        if (shop.ownerNotificationPhone) {
          await sendWhatsAppMessage({
            to: shop.ownerNotificationPhone,
            message: `El asistente de WhatsApp de ${shop.name} ya está activo y responde a tus pacientes.`,
            shopId: shop.id,
          }).catch(() => null);
          notified++;
        }
      }

      await db.shop.update({
        where: { id: shop.id },
        data: { whatsappLastHealthCheckAt: new Date() },
      });

      // ── Incidentes (T43) ──────────────────────────────────────────────────
      //
      // Se abren por causa, y solo lo que se abre **ahora** genera aviso. Un incidente que
      // ya estaba abierto incrementa su contador en silencio: la clínica ya lo sabe.
      const causas = causesFromHealthCheck(health);
      const nuevos: string[] = [];

      for (const causa of causas) {
        const r = await openIncident(db as never, { shopId: shop.id }, {
          cause: causa,
          phoneNumberId: shop.metaPhoneNumberId,
        });
        if (r.isNew) nuevos.push(causa);
      }

      // El chequeo se completó, así que la ausencia de una causa es evidencia de que
      // desapareció. Un chequeo que hubiera fallado no cerraría nada (ver el catch).
      await resolveAbsentIncidents(
        db as never,
        { shopId: shop.id },
        causas,
        `cron whatsapp-health ${new Date().toISOString()}`,
        { checkSucceeded: true },
      );

      // Avisar solo de lo que acaba de aparecer, y nunca de un alta en curso.
      if (nuevos.length > 0 && !onlyPending && shop.ownerNotificationPhone) {
        const issues = [...health.critical, ...health.warnings];
        const message = `El WhatsApp de ${shop.name} en IAEVA necesita atención:\n\n${issues.map(i => `• ${i.message}`).join('\n')}\n\nRevísalo en ${process.env.APP_URL || 'https://app.iaeva.com'}/dashboard/channel`;
        await sendWhatsAppMessage({
          to: shop.ownerNotificationPhone,
          message,
          shopId: shop.id,
        }).catch(() => null);
        notified++;
      }

      processed++;
    } catch (err: any) {
      // Un chequeo que falla no es una clínica sana. Antes esto solo iba a consola y el
      // ciclo seguía; ahora queda registrado con **su** causa: un corte de red abre un
      // incidente de transporte, no uno de token inválido.
      console.error(`[cron whatsapp-health] error for ${shop.id}:`, err?.message);

      const causa = causeFromError(err);
      if (causa) {
        await openIncident(db as never, { shopId: shop.id }, {
          cause: causa,
          phoneNumberId: shop.metaPhoneNumberId,
          detail: err?.message ?? null,
        }).catch(() => null);
      }
      // No se cierra ningún incidente: no se pudo comprobar nada.
      failed++;
    }
  }

  return NextResponse.json({
    ok: true, processed, repaired, transitioned, notified, failed,
  });
}
