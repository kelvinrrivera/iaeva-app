/**
 * Cron: seguimientos administrativos y caducidad de ofertas (T38, T39).
 *
 *   GET /api/cron/followups
 *
 * Recorre las clínicas, evalúa los seguimientos vencidos y caduca las ofertas de hueco
 * pasadas de plazo. No envía: encola en la outbox, que la despacha su propio cron.
 *
 * Cada 30 minutos. Los seguimientos se miden en horas —48 entre contactos—, así que más
 * frecuencia no adelanta nada y multiplica el trabajo en vacío.
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/db';
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { processDueFollowups } from '@/lib/followup/worker';
import { expireStaleOffers } from '@/lib/waitlist/offers';
import { evaluateMarket } from '@/lib/compliance/gate';
import { loadMarketRegistry } from '@/lib/compliance/registry';
import { isWithinQuietHours } from '@/lib/whatsapp/quiet-hours';

function verifyCronSecret(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[followups] CRON_SECRET no está configurado');
    return false;
  }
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

  const runId = await startCronRun('followups');
  const now = new Date();

  // El registro de mercados se carga una vez por ciclo, no por clínica: es el mismo
  // fichero para todas y releerlo N veces solo añade trabajo.
  const registry = loadMarketRegistry();

  try {
    // Solo clínicas con seguimientos vivos: recorrer todas gastaría el ciclo en vacío.
    const shopIds = (
      await prisma.followupEnrollment.findMany({
        where: { status: 'active' },
        select: { shopId: true },
        distinct: ['shopId'],
      })
    ).map((r) => r.shopId);

    let encolados = 0;
    let detenidos = 0;
    let fallidos = 0;
    let ofertasCaducadas = 0;

    for (const shopId of shopIds) {
      const result = await processDueFollowups(prisma, { shopId }, {
        now,
        limit: 50,

        // El horario lo decide la clínica. Sin configuración de silencio se asume la
        // ventana por defecto, que es la conservadora: no se contacta de madrugada
        // porque falte una fila.
        withinAllowedHours: async (id) => {
          const shop = await prisma.shop.findUnique({
            where: { id },
            select: { timezone: true, reminderConfig: true },
          });
          if (!shop) return false;
          const { quiet } = isWithinQuietHours(
            now, shop.reminderConfig, shop.timezone, 'regular',
          );
          return !quiet;
        },

        // Mercado cerrado = no sale nada. Los mercados arrancan todos cerrados y esta
        // comprobación es lo que lo hace efectivo en el camino real.
        marketAllowed: async (id) => {
          const shop = await prisma.shop.findUnique({
            where: { id },
            select: { country: true, language: true },
          });
          // Sin país declarado no se puede evaluar la política, y no evaluar no es
          // sinónimo de permitir.
          if (!shop?.country) return false;

          return evaluateMarket(
            {
              market: shop.country,
              feature: 'whatsapp',
              locale: shop.language ?? 'es',
              provider: 'meta',
            },
            now,
            registry,
          ).allowed;
        },

        // Sin teléfono verificable no se envía: el plan pide pausar y derivar si no se
        // puede asociar con seguridad.
        resolveRecipient: async (clientId) => {
          if (!clientId) return null;
          const client = await prisma.client.findFirst({
            where: { id: clientId, shopId },
            select: { phoneNumber: true },
          });
          return client?.phoneNumber ?? null;
        },
      });

      encolados += result.enqueued;
      detenidos += result.stopped;
      fallidos += result.failed;

      const caducadas = await expireStaleOffers(prisma, { shopId }, now);
      ofertasCaducadas += caducadas.expired;
    }

    await finishCronRun(runId, {
      status: fallidos > 0 ? 'partial' : 'success',
      itemsSent: encolados,
      itemsErrors: fallidos,
      itemsDeferred: detenidos,
      details: { shops: shopIds.length, ofertasCaducadas },
    });

    return NextResponse.json({
      ok: true,
      shops: shopIds.length,
      encolados, detenidos, fallidos, ofertasCaducadas,
    });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    await finishCronRun(runId, {
      status: 'failed', itemsSent: 0, itemsErrors: 1, errorMessage: mensaje,
    });
    console.error('[followups] fallo:', mensaje);
    return NextResponse.json({ ok: false, error: mensaje }, { status: 500 });
  }
}
